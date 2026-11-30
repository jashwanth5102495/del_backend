# Project memory — Food Logistics Platform

_Last updated: 2026-11-29. This is the handoff source of truth._

## State

The platform is split into four independent repositories: `backend` (this repo), `super-admin`, `customer-app` and `partner-app`. Shared contracts are vendored into each repository under `vendor/`, so every repo installs, builds and deploys on its own. Deployment settings per host are in `DEPLOYMENT.md`.

The monorepo is feature-complete for the v1.0 scope in this repository:

- `backend` — Express/Prisma API with 70 models, initial SQL migration, seed data, 20 backend modules, Socket.IO gateway, jobs, adapters.
- `packages/shared-types`, `shared-constants`, `shared-validation`, `api-client` — contracts used by all three clients.
- `super-admin` — full operations console, production build passing.
- `customer-app` — Expo Router app with auth, commerce, orders, truck booking, live tracking, quotations, business, addresses, support.
- `partner-app` — Expo Router app with onboarding, offers, trip workflow, background GPS + offline queue, earnings/payouts, profile.

Typechecks pass for all four TypeScript projects. The admin production build passes. The API unit suite passes (2 files, 20 tests). No database was available in this environment, so migrations, seeds, API runtime and DB-backed integration tests were **not** executed here.

## Hard constraints to preserve

1. **One backend.** No app may call another app or query the database directly. All business logic (pricing, stock, dispatch, OTP, commissions) stays in the API.
2. **Money is integer paise.** Prisma `Int`; max ≈ ₹2.14 crore per document (PostgreSQL INTEGER limit). Migrate to `BigInt` before high-value freight.
3. **Timeline is server-authored.** Mobile apps render the API timeline; they never append their own stages. Stage names live in `TRACKING_STAGE_LABELS`.
4. **No fabricated tracking.** If no GPS record exists, show “no position yet”; if older than `LOCATION_STALE_SECONDS`, show STALE and the last known point. Never animate a vehicle from fake coordinates.
5. **Integrations fail closed.** Adapters throw `INTEGRATION_NOT_CONFIGURED`; do not add silent success paths.
6. **Secrets stay server-side.** Razorpay secret, S3 keys, FCM key, SMS key and Maps key never enter client bundles. The admin map uses `VITE_GOOGLE_MAPS_API_KEY` (restrict it by HTTP referrer).

## Key flows

- **Registration**: `POST /auth/otp/request {purpose: REGISTER}` → `POST /auth/register {otp,...}`. `OTP_DEBUG_RETURN=true` (non-production only) returns `devOtp`.
- **Checkout**: cart → `POST /orders/checkout` with `addressId`, `paymentMethod`, optional coupon, `idempotencyKey`. API allocates stock across warehouses, creates shipments, reserves inventory, snapshots address. Delivery dispatch creates a linked `TransportBooking`.
- **Booking**: `POST /bookings/estimate` → `POST /bookings`; auto-dispatch offers to eligible partners; offer TTL from settings; partner accepts → `PARTNER_ACCEPTED`; trip state machine to `COMPLETED`; settlement creates commission/wallet entries; invoice ensured.
- **OTP handshake**: creation response includes pickup/delivery OTPs for the customer. `GET /bookings/:id/otp` (owner only) re-reads them. Partner must submit the pickup OTP for `LOADED` and the delivery OTP for `DELIVERED`. Customer app shows both codes on the booking screen and the delivery code on eligible orders.
- **Tracking**: partner app starts `expo-location` background updates when a trip is active, POSTs `/tracking/location`, buffers up to 20 points offline; API persists `LocationPing`, caches latest point, emits to `booking:<id>`, `admin:tracking`, `user:<customerId>`; `GET /tracking/active` returns snapshots with stale flags; `tracking:timeline` refresh triggers after stage changes.

## Demo accounts

`admin@foodlogistics.local / Admin@12345` (Super Admin). Seed prints customer/business/partner logins. All are development-only.

## Known deviations (intentional, documented)

- Secondary backend modules use routes + service (+ controller/validation where needed) instead of the full six-file layout. Core modules (orders, bookings, dispatch, tracking, payments, auth) follow the complete split.
- Recurring order job logs due schedules but does not auto-create orders; payment mandate semantics are unresolved.
- Razorpay server-side order creation, signature verification and webhook handling exist; the customer app does not embed a Razorpay UI SDK, so online payment completion must happen through the provider checkout once keys/SDK are added.
- S3-dependent uploads (KYC documents, proof-of-delivery photos, business documents) surface “upload unavailable” in the apps until credentials are configured. The API uploads module is implemented.
- Admin bundle is one ~1.03 MB chunk; code-splitting is a roadmap item, not a correctness issue.
- Mobile apps are typechecked but were not run on a device/emulator here; Google Maps Android key placeholders remain.

## Open items / next actions

1. Provision PostgreSQL + Redis; run `migrate deploy`, seed, then execute API integration tests (auth, checkout, dispatch, tracking, webhook signature).
2. Add DB-backed integration and Socket.IO end-to-end tests (currently only pure unit tests exist).
3. Configure Razorpay/S3/FCM/Maps/SMS credentials; add Razorpay checkout SDK to the customer app; restrict the Maps key.
4. Run both Expo apps on devices; verify background location, notifications, and map keys with a development build.
5. Add EAS build config and CI (lint, typecheck, tests, migration check).
6. Decide recurring-order and credit-mandate policy; then enable auto-creation.
7. Split admin bundle per route; add Playwright smoke tests for login/orders/tracking.
8. Replace Unsplash placeholder product images with owned assets.
