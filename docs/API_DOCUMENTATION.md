# API documentation

Base URL: `http://localhost:4000/api/v1` (version from `API_VERSION`). Socket.IO shares the same origin. Health `GET /health`, metrics `GET /metrics`, discovery `GET /api/v1/meta`.

## Envelope

```json
{ "success": true, "data": { }, "meta": { "page": 1, "pageSize": 20, "total": 42, "totalPages": 3 } }
```

```json
{ "success": false, "error": { "code": "VALIDATION_ERROR", "message": "…", "details": [] }, "requestId": "…" }
```

- Pagination: `page` (default 1), `pageSize` (default 20, max 100).
- Auth: `Authorization: Bearer <accessToken>`.
- Every response carries `x-request-id`; include it in support reports.
- Idempotency: `idempotencyKey` on checkout/booking creation (8–80 chars).

## Error codes

`VALIDATION_ERROR` (400/422), `UNAUTHORIZED` (401), `FORBIDDEN` (403), `NOT_FOUND` (404), `CONFLICT` (409), `RATE_LIMITED` (429), `INTEGRATION_NOT_CONFIGURED` (503), `INTERNAL_ERROR` (500). Errors return the same envelope and never leak stack traces in production.

## Endpoint catalogue

### Auth — `/auth`
| Method | Path | Notes |
| --- | --- | --- |
| POST | `/otp/request` | `{phone, purpose: LOGIN\|REGISTER}`; debug OTP only in non-production with `OTP_DEBUG_RETURN` |
| POST | `/otp/verify` | `{phone, otp, purpose}` → session (LOGIN) |
| POST | `/register` | `{fullName, phone, otp, email?, accountType, businessName?, gstin?}` → session |
| POST | `/login` | staff email/password |
| POST | `/refresh` | rotate refresh token; reuse revokes family |
| POST | `/logout` | revoke refresh token |
| GET | `/me` | current user, roles, permissions |
| POST | `/forgot-password`, `/reset-password` | staff password reset |

### Catalogue — `/categories`, `/products`, `/inventory`, `/warehouses`
| Method | Path | Notes |
| --- | --- | --- |
| GET | `/categories` | active categories with product counts |
| POST/PATCH/DELETE | `/categories[/:id]` | `categories:write` |
| GET | `/products` | filters: search, categoryId, status, sortBy/sortOrder; tier-filtered prices |
| GET | `/products/:id` | single product |
| POST/PATCH/DELETE | `/products[/:id]` | `products:write`; DELETE archives |
| PATCH | `/products/:id/prices/:priceId` | slab/price change |
| GET | `/inventory` | stock rows; `lowStock=true`, warehouseId, search |
| GET | `/inventory/summary`, `/low-stock`, `/movements` | reporting |
| POST | `/inventory/receipts`, `/inventory/transfers` | `inventory:write` |
| PATCH | `/inventory/:id/adjust` | cycle count with reason |
| GET/POST/PATCH | `/warehouses[/:id]` | warehouse CRUD; `PUT /:id/staff` |

### Cart & orders — `/cart`, `/orders`
| Method | Path | Notes |
| --- | --- | --- |
| GET | `/cart` | server-priced cart |
| POST | `/cart/items` | `{productId, quantity}` |
| PATCH/DELETE | `/cart/items/:id` | quantity / remove |
| POST | `/cart/coupon` | validate + apply |
| POST | `/orders/checkout` | `{addressId, paymentMethod, couponCode?, scheduledFor?, customerNote?, idempotencyKey?}` |
| GET | `/orders` | own orders for customers; staff see all; filters status/orderType/search |
| GET | `/orders/:id` | detail with items, shipment, timeline |
| PATCH | `/orders/:id/status` | staff lifecycle; `orders:write` |
| POST | `/orders/:id/cancel` | reason; releases reservations |
| POST | `/orders/:id/returns` | return request |

### Transport — `/bookings`, `/dispatch`, `/quotations`
| Method | Path | Notes |
| --- | --- | --- |
| POST | `/bookings/estimate` | `{vehicleCategoryId, stops[{lat,lng}], weightKg, vehicleCount?, waitingHours?, requiresRefrigeration?}` |
| POST | `/bookings` | full booking; returns pickup/delivery OTPs to the customer |
| GET | `/bookings` | customer own / staff all; filters status, bookingType, search |
| GET | `/bookings/:id` | detail + stops, cargo, assignment, timeline |
| GET | `/bookings/:id/otp` | **owner only**; pickup/delivery codes |
| PATCH | `/bookings/:id/status` | state machine; OTP required for LOADED/DELIVERED; proofOfDelivery for DELIVERED |
| POST | `/bookings/:id/cancel` | reason |
| POST | `/bookings/:id/assign` | `bookings:assign`; partner + vehicle |
| GET | `/dispatch/queue` | waiting bookings |
| GET | `/dispatch/partners` | eligible online verified partners by category |
| POST | `/dispatch/auto-assign/:bookingId` | creates an expiring offer |
| POST | `/dispatch/expire-offers` | job/admin trigger |
| POST | `/dispatch/assign/:id` | manual assignment |
| GET | `/quotations` | customer own / staff all |
| POST | `/quotations` | request from order/booking |
| POST | `/quotations/:id/respond` | `quotations:write` amount/tax/validUntil |
| POST | `/quotations/:id/accept`, `/reject` | customer decision |

### Tracking — `/tracking`, `/timeline`
| Method | Path | Notes |
| --- | --- | --- |
| POST | `/tracking/location` | partner GPS ingest; rate limited; `{bookingId?, shipmentId?, latitude, longitude, heading?, speedKph?, accuracyMeters?, recordedAt, clientEventId?}` |
| GET | `/tracking/booking/:id` | snapshot; customer/assigned partner/staff |
| GET | `/tracking/booking/:id/history` | GPS history |
| GET | `/tracking/order/:id` | order snapshot |
| GET | `/tracking/active` | `tracking:read`; active shipments |
| GET | `/tracking/stale` | `tracking:read`; no recent GPS |
| GET | `/timeline/:bookingId` | backend-authored timeline |

### Partner self-service — `/partners/me`
`GET /me`, `POST /onboarding`, `PATCH /availability`, `GET/POST /vehicles`, `PATCH /vehicles/:vehicleId`, `GET/POST /documents`, `POST /bank-account`, `GET /earnings`, `GET /requests`, `POST /offers/:bookingId/respond`, `GET /trips`, `PATCH /trips/:id/status`, `GET /wallet`, `POST /payouts`.

Admin partner endpoints: `GET /partners`, `GET /partners/:id`, `POST /partners/:id/verify`, `POST /partners/:id/suspend`, `POST /partners/documents/:documentId/review`.

### Finance — `/payments`, `/refunds`, `/commissions`, `/payouts`, `/invoices`
| Method | Path | Notes |
| --- | --- | --- |
| POST | `/payments/razorpay/create` | server order creation (fails closed without keys) |
| POST | `/payments/razorpay/verify` | signature verification |
| POST | `/payments/razorpay/webhook` | raw body HMAC verification |
| POST | `/payments/cod/collect` | `payments:write` |
| GET | `/payments`, `/payments/:id` | scoped listing |
| POST | `/payments/:id/reconcile` | `payments:write` |
| GET/POST | `/refunds` | `refunds:write` |
| GET | `/commissions` | `commissions:read` |
| GET | `/payouts`, `/payouts/summary` | `payouts:read` |
| POST | `/payouts/:id/decision` | APPROVE/REJECT/MARK_PAID |
| GET | `/invoices`, `/invoices/:id` | scoped |
| GET | `/invoices/:id/pdf` | PDF stream |
| POST | `/invoices/order/:id`, `/invoices/booking/:id` | ensure invoice |

### Engagement & admin — `/customers`, `/businesses`, `/staff`, `/roles`, `/support`, `/reports`, `/settings`, `/notifications`, `/promotions`, `/reviews`, `/uploads`, `/vehicles`, `/users`
- Customers: `GET /customers`, `GET /customers/:id`, `PATCH /customers/:id/status`, self addresses at `/customers/me/addresses`.
- Businesses: `GET /businesses`, `GET /businesses/:id`, `POST /businesses/:id/verify`, `POST /businesses/:id/credit-decision`; self at `/businesses/me`.
- Staff/roles: paginated staff CRUD, role permission editing, permission catalogue.
- Support: tickets, messages, internal notes, status/priority.
- Reports: `/reports/dashboard`, `/orders`, `/revenue`, `/logistics`, `/partners`, `/inventory`, `/export/:resource` (CSV: orders|bookings|payments|partners).
- Settings: `GET/PUT /settings`, `PUT /settings/:key`, `GET /settings/audit-logs`, `/audit-logs/export`.
- Notifications: list, read/read-all, device token, broadcast by audience.
- Promotions: coupons CRUD (server-evaluated), public active list, `/validate`.
- Reviews, uploads (presigned S3), vehicle categories and verification.

## Socket.IO

Connect with `auth: { token: <accessToken> }`. Events used by clients:

| Event | Direction | Purpose |
| --- | --- | --- |
| `tracking:subscribe` / `tracking:unsubscribe` | client → server | join/leave `booking:<id>` after authorization |
| `driver:location:update` | server → room | location, heading, speed, ETA, distance remaining |
| `tracking:timeline` | server → room | timeline changed; refetch snapshot |
| `offer:created`, `offer:expired` | server → partner room | dispatch offers |
| `booking:created`, `booking:assigned`, `booking:accepted`, `booking:cancelled` | server → rooms | lifecycle |
| `order:updated` | server → user room | order status |
| `notification:new` | server → user room | in-app notification |

Rooms: `user:<id>`, `booking:<id>`, `order:<id>`, `partner:<id>`, `dispatch:operations`, `admin:tracking`.

## Webhooks

`POST /payments/razorpay/webhook` requires the raw body and `x-razorpay-signature`; invalid signatures are rejected. Configure the URL in Razorpay and set `RAZORPAY_WEBHOOK_SECRET`.

## Rate limits

Global limiter on `/api/v1`; stricter limits on auth/OTP and location ingest. Exceeding returns `RATE_LIMITED` with retry guidance.
