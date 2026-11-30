# Decision log

## ADR-001 — One centralized API and database
**Decision:** All three clients use the same Express/Prisma API; no client-side business rules or second backend.
**Why:** The brief requires shared entities and authorized realtime events without duplicated logic. It also keeps pricing, stock and dispatch consistent.
**Consequences:** Mobile apps require network access for mutations; offline support is limited to buffered GPS points and cached reads.

## ADR-002 — pnpm workspaces + turbo, hoisted node linker
**Decision:** pnpm monorepo with `node-linker=hoisted`.
**Why:** Metro (Expo) does not reliably resolve pnpm's isolated symlinks; hoisting avoids custom Metro resolver patches.
**Consequences:** Larger `node_modules`; dependency boundaries are convention-enforced.

## ADR-003 — Money as integer paise (`Int`)
**Decision:** Store all amounts as integer paise, never floats.
**Why:** Exact arithmetic for GST, commissions, slabs and refunds.
**Consequences:** `Int` caps a document at ≈ ₹2.14 crore. A future `BigInt` migration is required for high-value freight; documented in the schema docs.

## ADR-004 — API bundles shared TypeScript packages
**Decision:** API build uses tsup and bundles `@flp/*` packages; shared packages export TS source.
**Why:** Avoids a separate build/watch step for shared code and prevents stale `dist` contracts at runtime.
**Consequences:** API build must include the packages (`--no-external`); published packages are internal-only.

## ADR-005 — Fail-closed integrations
**Decision:** Razorpay, S3, FCM, SMS and Maps adapters throw `INTEGRATION_NOT_CONFIGURED` when credentials are missing; no silent fallback or fake success.
**Why:** The brief forbids pretending credentials exist. Silent success would corrupt payments and trust.
**Consequences:** Local demos cannot exercise those paths; the API `/meta` exposes feature flags and `/health` reports degraded readiness.

## ADR-006 — Redis optional locally, required in production
**Decision:** If `REDIS_URL` is absent in development, use an in-process cache and warn. Production env validation requires Redis and a strong JWT secret.
**Why:** Developer setup should not require Redis; multi-instance correctness and Socket.IO fan-out need it in production.
**Consequences:** Local realtime is single-process only.

## ADR-007 — Refresh token rotation with reuse detection
**Decision:** Store only hashes of refresh tokens; rotate on every refresh; reuse revokes the token family.
**Why:** Limits damage from stolen refresh tokens and detects replay.
**Consequences:** Clients must persist the newest token; a lost rotation forces re-login.

## ADR-008 — DB-rehydrated permissions per request
**Decision:** JWT carries identity only; roles and permissions are loaded from the database for each request.
**Why:** Permission and suspension changes take effect immediately instead of waiting for token expiry.
**Consequences:** One extra query per authenticated request; acceptable at current scale and candidate for short-lived caching.

## ADR-009 — Operational OTPs encrypted, not hashed
**Decision:** Pickup/delivery OTPs are sealed with AES-256-GCM so the booking owner can retrieve them after creation; auth OTPs remain hashed.
**Why:** The customer must be able to show the code later; hashing would make retrieval impossible. Owner-only retrieval and encryption limit exposure.
**Consequences:** `ENCRYPTION_KEY` is mandatory; key rotation requires re-sealing or invalidating active codes.

## ADR-010 — Server-authored tracking timeline
**Decision:** Timeline stages are derived from booking status by the API and appended once; clients only render.
**Why:** Prevents divergent or fabricated stage histories between admin, customer and partner.
**Consequences:** New statuses must map to a stage or intentionally produce no timeline entry.

## ADR-011 — Commerce delivery reuses logistics bookings
**Decision:** Delivery dispatch creates a linked `TransportBooking` so tracking, dispatch and settlement have one implementation.
**Why:** Avoids two tracking stacks and keeps rider assignment consistent.
**Consequences:** Orders gain a shipment→booking link; order delivery status is derived from the linked trip.

## ADR-012 — Stateless OTPs returned only in development
**Decision:** Return `devOtp` only when `OTP_DEBUG_RETURN=true` and `NODE_ENV !== production`; otherwise the SMS adapter must deliver.
**Why:** Keeps testability without leaking codes in production.
**Consequences:** Without SMS credentials, OTP login cannot work outside development; clearly documented.

## ADR-013 — Deferred recurring-order auto-creation
**Decision:** The recurring-order job logs due schedules but does not create orders.
**Why:** Auto-charging or credit-auto-debiting without a mandate is a financial and legal risk.
**Consequences:** Recurring orders are stored but inert until payment-mandate policy is decided.

## ADR-014 — Maps fallback is labelled, not simulated
**Decision:** Without Google Maps, distance uses haversine straight-line estimation and responses label `routeSource`.
**Why:** Fabricating road routes or ETAs would mislead customers and dispatchers.
**Consequences:** Fare estimates can be conservative; production should configure Maps.

## ADR-015 — Hand-rolled shadcn-style admin primitives
**Decision:** Build accessible primitives (button, input, dialog, table, badge, toast) in-repo instead of adding the shadcn CLI/runtime.
**Why:** Keeps the bundle and dependency surface predictable in a monorepo without a design-system package.
**Consequences:** The team owns accessibility and component evolution.
