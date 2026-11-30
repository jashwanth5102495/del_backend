# Development roadmap

## Phase 0 — Foundations ✅
Monorepo, pnpm/turbo, TypeScript configs, shared contracts, env validation, Prisma schema (70 models), initial migration, seed data, Docker/Nginx/Prometheus scaffolding.

## Phase 1 — Platform core ✅
Auth (OTP, JWT, refresh rotation, RBAC), staff/roles, customers/businesses, partners/fleet, catalogue/pricing, inventory/warehouses, cart/coupons, orders/checkout with stock allocation, audit and rate limits.

## Phase 2 — Logistics core ✅
Bookings + fare engine, dispatch with expiring offers and manual assignment, trip state machine, OTP handshake, proof of delivery, tracking snapshots/timeline/stale states, Socket.IO rooms, quotations.

## Phase 3 — Finance & operations ✅
Payments (Razorpay server + COD + credit), refunds, commissions, wallets, payouts, GST invoices with PDF, reports + CSV, support, notifications, settings, admin console, customer and partner apps.

## Phase 4 — Verification & hardening 🔜 (next)
1. **Database bring-up**: provision PostgreSQL 14+ (and Redis), run `migrate deploy`, seed, verify every dashboard query and report.
2. **Integration tests**: supertest against a disposable database for auth/authz, checkout (success, out-of-stock, idempotent retry), cancellation release, booking transitions, OTP gating, refunds, payout decisions, webhook signature reject.
3. **Realtime tests**: two socket clients, subscribe authorization (customer vs stranger vs staff), stale/live transitions, reconnect, offer broadcast.
4. **Mobile device runs**: development build for partner background location, FCM push, Maps keys, offline queue flush, OTP handshake end to end.
5. **CI**: install → typecheck → unit + integration tests → admin build → Prisma migration drift check. Block on failures.

## Phase 5 — Integrations & payments 🔜
Configure Razorpay, S3, FCM, SMS, Google Maps. Add Razorpay React Native checkout and payment-result verification in the customer app. Enable document/photo upload with presigned URLs. Restrict API keys. Enable FCM device registration in both apps with delivery receipts.

## Phase 6 — Scale & polish 🔜
- `LocationPing` partitioning/retention; move ETA to a routing provider with fallback.
- Route-level code splitting in admin; Playwright smoke suite (login, order status, tracking).
- Partner payout reconciliation exports and accounting integration.
- Search (Postgres FTS or Meilisearch), recommendations, reorder flows.
- Accessibility pass, offline catalogue caching, i18n, dark mode tokens.
- EAS build profiles + store metadata; observability dashboards and alerting.

## Phase 7 — Product expansion (not started)
Recurring orders with payment mandates, multi-stop route optimisation, warehouse transfer planning, returns pickup workflow, dynamic surge pricing, customer wallet/top-ups, partner incentives, third-party seller onboarding.

## Definition of done for v1 production
- [ ] Migrations applied on staging and production with backups.
- [ ] Integration + realtime tests green in CI.
- [ ] All five integrations configured and smoke-tested.
- [ ] Both apps installed from signed builds, permission flows verified on Android and iOS.
- [ ] Load test on tracking ingest and checkout.
- [ ] Security review: secrets, rate limits, object ownership, webhook verification, dependency audit.
- [ ] Runbooks for dispatch outage, stale GPS, payment reconciliation and payout failures.
