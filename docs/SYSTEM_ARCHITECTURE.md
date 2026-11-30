# System architecture

## Topology

```
┌──────────────────┐   ┌──────────────────┐   ┌──────────────────┐
│  Admin (Vite)    │   │ Customer (Expo)  │   │ Partner (Expo)   │
│  React SPA       │   │ RN + Expo Router │   │ RN + Expo Router │
└────────┬─────────┘   └────────┬─────────┘   └────────┬─────────┘
         │ HTTPS / WSS          │ HTTPS / WSS          │ HTTPS / WSS
         └──────────────┬───────┴──────────┬───────────┘
                        ▼                  ▼
              ┌──────────────────────────────────┐
              │  backend (Express + TS)     │
              │  REST /api/v1  ·  Socket.IO      │
              │  auth · pricing · orders ·       │
              │  dispatch · tracking · finance   │
              └───────┬──────────┬───────┬───────┘
                      │          │       │
                 Prisma│     Redis│       │Adapters
                      ▼          ▼       ▼
              PostgreSQL   cache/pubsub  Razorpay · S3 · FCM
              (source of   (optional)    Maps · SMS
               truth)
```

- **Single writer**: only the API mutates PostgreSQL. Admin and mobile clients use the typed `ApiClient`.
- **Stateless HTTP**: JWT access token (15 min) + hashed refresh token rotation. Permissions are re-read from the DB per request.
- **Realtime**: Socket.IO authenticates the JWT during handshake; room membership is checked on subscribe. Redis adapter is enabled when `REDIS_URL` exists, so multiple API instances broadcast correctly.
- **Deployment**: Dockerfile for the API, docker-compose for Postgres/Redis, Nginx sample with WebSocket upgrade headers, Prometheus scrape config.

## Request pipeline (API)

`requestContext` (request ID) → `helmet`/CORS/compression → JSON body (raw body retained for Razorpay webhooks) → rate limiter → route validation (`zod`) → `authenticate` → `requirePermission` / ownership checks → controller → service → Prisma transaction → response envelope → `errorHandler` (typed `AppError` + requestId) → pino log + metrics.

## Realtime tracking pipeline

```
Partner device (expo-location)
        │ every 15 s / 25 m (foreground + background task)
        │ offline? buffer up to 20 points in SecureStore
        ▼
POST /api/v1/tracking/location        (JWT, partner owns booking)
        ▼
trackingService.recordLocation
  ├─ validate booking + assignment + status
  ├─ persist LocationPing
  ├─ update Redis/in-memory latest location (TTL)
  ├─ emit driver:location:update → booking:<id>, admin:tracking, user:<customerId>
  └─ optional Google Roads ETA (otherwise straight-line estimate, labelled)
        ▼
GET /api/v1/tracking/booking/:id and /active
  ├─ driver + vehicle + pickup/drop-off
  ├─ last location, distance remaining, ETA
  ├─ stale flag from LOCATION_STALE_SECONDS
  └─ timeline from TrackingEvent rows (server-authored)
```

Customer and admin subscribe with `tracking:subscribe {bookingId}`; the gateway verifies the caller is the customer, assigned partner or staff with `tracking:read`. `tracking:unsubscribe` leaves the room. Stage changes emit `tracking:timeline` to refresh timelines.

## Status → timeline stages

`PENDING_ASSIGNMENT/SEARCHING_PARTNER → BOOKING_CREATED`, `ASSIGNED/PARTNER_ACCEPTED/EN_ROUTE_PICKUP → PARTNER_ASSIGNED`, `AT_PICKUP → DRIVER_REACHED_PICKUP`, `LOADED → CARGO_PICKED_UP`, `IN_TRANSIT → IN_TRANSIT`, `NEARING_DESTINATION → NEARING_DESTINATION`, `DELIVERED/COMPLETED → DELIVERED`. `appendStageOnce` prevents duplicates.

## Auth and authorization

- OTPs: hashed at rest, attempt-limited, expiry from env; debug return only when explicitly enabled outside production.
- Refresh tokens: random opaque value, SHA-256 hash stored, rotated on use; reuse revokes the token family.
- Operations OTPs (pickup/delivery): AES-256-GCM sealed with `ENCRYPTION_KEY`, readable only by the booking owner via `/bookings/:id/otp`; partner verification never returns the code.
- RBAC: permission strings (`orders:read`, `payouts:write`, …) seeded in DB; SUPER_ADMIN bypass is explicit; ownership checks in services, not controllers.

## Data consistency

- Checkout, booking creation, assignment, status transitions, refunds, payouts and settlement run inside `prisma.$transaction`.
- Stock rows are updated with atomic increments/decrements; reservations prevent oversell.
- Idempotency keys on checkout/booking prevent duplicates on retries.
- Status transitions are validated against a transition map; illegal moves return 409/422.
- Audit records capture actor, before/after, IP and requestId for privileged actions.

## Failure and degradation

| Dependency | Behaviour without it |
| --- | --- |
| PostgreSQL | API cannot serve data; process fails fast at boot (Prisma connection) |
| Redis | In-process cache + single-instance sockets; warning logged; production env requires `REDIS_URL` |
| Razorpay | `INTEGRATION_NOT_CONFIGURED` on online payment creation/verification |
| S3 | Upload endpoints return configuration error; apps explain the limitation |
| FCM | Push skipped and logged; in-app notification still stored |
| SMS | OTP request fails closed unless debug return is enabled |
| Google Maps | Straight-line distance/ETA, flagged `routeSource: "straight-line-estimate"` |

## Observability

- pino structured logs with request IDs and redaction.
- Prometheus metrics at `/metrics` (HTTP duration/status, business counters).
- `/health` reports database, Redis and integration readiness (degraded vs down).
- Audit log query/export in admin settings.

## Scaling notes

- API is stateless; scale horizontally behind a load balancer with sticky sessions disabled and the Redis Socket.IO adapter enabled.
- Dispatch offer expiry and housekeeping jobs must run as a single scheduler instance (or be leader-elected) to avoid duplicate work.
- `LocationPing` is high-volume: partition/retention policy required (e.g. monthly partitions, 90-day retention) before fleet scale.
- Move invoice PDFs to object storage when S3 is enabled instead of streaming from memory.
