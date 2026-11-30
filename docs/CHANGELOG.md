# Changelog

## v1.0.0 — 2026-11-29

Initial full-stack build of the Food Logistics Platform.

### Added — backend (`backend`)
- Prisma schema with **70 models** and an initial SQL migration (2015 lines) plus seed data: permissions, six staff roles/users, warehouse, categories, 16 products, demo customer/business/partner.
- Auth: OTP request/verify/register, staff password login, refresh rotation with reuse detection, logout, password reset, `/me`, rate limits, audit logging.
- RBAC middleware with DB-rehydrated permissions; staff and role management; permission catalogue.
- Customers (profiles, addresses), businesses (KYC, credit), partners (onboarding, documents, bank, availability), vehicles/categories and verification.
- Catalogue: categories, products, tier prices, images; inventory ledger, receipts, transfers, adjustments, low stock; warehouses.
- Cart, coupons, checkout with multi-warehouse allocation, reservations, idempotency, addresses snapshot, order lifecycle, cancellation/returns, shipments and `ShipmentItem`.
- Logistics: fare estimate (Google Maps adapter or labelled straight-line fallback), immediate/scheduled/quotation bookings, auto-dispatch with expiring offers, manual assignment, dispatch queue, trip state machine, pickup/delivery OTP sealing and verification, proof of delivery, settlement.
- Tracking: partner location ingest with ownership checks, Redis/in-memory latest point, periodic `TrackingLocation`, server-authored `TrackingEvent` timeline, snapshots, active/stale endpoints, socket rooms.
- Finance: Razorpay order creation/verification/webhook raw-body HMAC, COD collection, reconciliation, refunds, commissions, partner wallets, payout requests/decisions, GST invoices with PDFKit.
- Quotations, notifications (in-app + FCM adapter + SMS adapter), broadcasts, device tokens, reviews, support tickets, reports with CSV export, settings + platform config cache, audit log API, S3 presigned uploads.
- Socket.IO gateway with JWT handshake, authorized subscriptions and Redis adapter when configured.
- Jobs for offer expiry, housekeeping and recurring-order due logging.

### Added — shared packages
`shared-types` (enums, DTOs, tracking stage map, socket payloads), `shared-constants` (permissions, roles, nav, socket events, taxonomy), `shared-validation` (Zod request contracts), `api-client` (typed client with refresh handling and endpoints).

### Added — admin web
React/Vite console: login, dashboard with charts, orders + detail, bookings + detail, dispatch board, live tracking with stale states, quotations, products, categories, inventory, warehouses, promotions, customers, businesses, partners, vehicles, payments/refunds, payouts, invoices, pricing, reports, staff, roles, support, notifications, settings/audit log. Hand-rolled shadcn-style primitives, permission-gated routes, Google Maps fallback schematic map.

### Added — customer app
Expo Router app: OTP login/registration (individual/business/factory), catalogue with tier pricing, product detail, cart/coupons, checkout with addresses and payment method, orders + detail + cancellation, delivery verification code, truck booking wizard with GPS pinning and fare estimate, live booking tracking with socket updates and verification codes, quotations, business profile/credit request, addresses, support tickets, profile/sign-out.

### Added — partner app
Expo Router app: OTP login/registration, onboarding (licence + first vehicle), dashboard with availability, offers accept/reject, trip list, trip workflow with OTP + receiver proof, foreground/background GPS with 20-point offline queue, earnings/wallet, payout requests, documents/vehicles/bank account, sign-out. Background task registered at boot; sharing starts only during active trips.

### Added — infrastructure & docs
Docker compose (Postgres/Redis), API Dockerfile, Nginx sample with WebSocket upgrade, Prometheus config, `.env.example`, root README and eleven documents in `/docs`.

### Repository split
Split the monorepo into four standalone repositories: `backend` (API), `super-admin`, `customer-app`, `partner-app`. Shared contracts are vendored per repository under `vendor/` with `file:` dependencies, removing the workspace requirement. Each repo has its own lockfile, `.env.example`, `.gitignore`, README and deploy config (`Dockerfile` + `railway.json` for the backend, `vercel.json` for super-admin, `eas.json` for both apps).

### Verified in this workspace
| Check | Result |
| --- | --- |
| `backend` `tsc --noEmit` | pass |
| `backend` `vitest run` | 2 files, 20 tests pass |
| `prisma validate` / `generate` | pass |
| `super-admin` `tsc -b` | pass |
| `super-admin` `vite build` | pass (single ~1.03 MB JS chunk warning) |
| `customer-app` `tsc --noEmit` | pass |
| `partner-app` `tsc --noEmit` | pass |

### Not verified (environment limitations)
- PostgreSQL/Redis were unavailable: migrations, seed, API runtime, DB integration tests, socket E2E and mobile device runs were not executed here.
- Razorpay/S3/FCM/SMS/Maps credentials absent: those integrations are implemented but non-operational and fail closed.
- Expo apps were typechecked only; maps keys and background-location permissions require device validation.

### Known deviations
Partial six-file layout for secondary backend modules; recurring orders not auto-created; Razorpay UI SDK not embedded in the customer app; S3 uploads unavailable in mobile UIs without credentials; admin bundle not yet code-split.
