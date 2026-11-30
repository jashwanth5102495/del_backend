# Project blueprint

## Vision

A single operating system for food commerce and commercial road freight: households and businesses buy food at their account-tier price, while factories and distributors book trucks for bulk cargo — with one catalogue, one order ledger, one dispatch engine and one live-tracking pipeline.

## Personas

| Persona | Needs | Surface |
| --- | --- | --- |
| Individual customer | Browse, buy, pay, track delivery, raise support | Customer app |
| Business buyer (restaurant, supermarket, wholesaler) | Wholesale slabs, GST invoices, credit terms, repeat ordering | Customer app + admin |
| Factory / shipper | Truck category choice, fare estimate, scheduled pickup, consignment tracking | Customer app + admin |
| Driver-partner | Offers, navigation, OTP handshake, earnings, payouts | Partner app |
| Operations | Dispatch board, exceptions, manual assignment, quotations | Admin console |
| Finance | Payments, refunds, commissions, payouts, invoices, reports | Admin console |
| Verification | Partner/business KYC, vehicle approval | Admin console |
| Support | Tickets, order/booking context, refunds | Admin console |

## Data foundation

70 Prisma models on PostgreSQL, with an auditable stock ledger, event-authored tracking timeline, financial records that are never hard-deleted, and integer-paise money.

## Functional scope (v1)

### Commerce
- Category tree, product catalogue, images, SKUs, pack sizes, perishability, shelf life.
- Four price tiers with quantity slabs and account-type resolution; wholesale prices hidden from retail viewers.
- Cart, coupons (percent/flat, caps, limits, channel scoping), minimum order quantities.
- Multi-warehouse allocation, reservation on checkout, release on cancellation, stock ledger.
- Order lifecycle `PENDING_PAYMENT → PLACED → CONFIRMED → PROCESSING → PACKED → READY_FOR_DISPATCH → DISPATCHED → OUT_FOR_DELIVERY → DELIVERED`, cancellation/returns/refunds.
- COD, Razorpay (server integration), bank transfer, credit account; idempotent placement.
- GST invoices (PDF), reviews, support tickets.

### Logistics
- Vehicle categories with capacity and fare components; immediate, scheduled and quotation bookings.
- Pickup/intermediate/drop-off stops with contact and coordinates; cargo dimensions, refrigeration, fragility.
- Server-side fare estimate (base, distance, weight, loading, waiting, platform fee, GST), partner earning and commission.
- Auto-dispatch to eligible online verified partners with expiring offers; manual assignment; dispatch queue.
- Trip state machine, pickup/delivery OTP, proof of delivery, stale GPS handling.
- Settlements, partner wallet, payout requests and finance decisions.

### Platform
- OTP auth, JWT + refresh rotation, RBAC (permission strings), audit trail, rate limits, request IDs.
- Realtime rooms per booking/order/user/partner plus admin dispatch and tracking rooms.
- Notifications: in-app inbox, FCM push adapter, SMS adapter; broadcast by audience.
- Reports: revenue, orders, logistics, partners, inventory; CSV exports.
- Settings: commission, GST, platform fee, offer TTL, stale threshold, support email.

## Journeys

1. **Retail order** — OTP login → catalogue → product → cart → address → COD checkout → order status → delivery tracking → support if needed.
2. **Wholesale order** — Business registration → KYC verification → wholesale price tier → larger MOQ → GST invoice → credit payment.
3. **Factory cargo** — Truck category → stops + cargo → estimate → booking → auto-dispatch → partner accepts → live map + timeline → pickup/delivery OTP → invoice and settlement.
4. **Quotation freight** — Customer requests quotation → operations responds with amount/validity → customer accepts → booking created and dispatched.
5. **Partner day** — Go online → receive offer → accept → background GPS on → pickup OTP → transit → delivery OTP + receiver name → trip closed → earnings → payout request.
6. **Exception** — Offer expires → next partner or manual assignment; GPS stale → customer sees last known with warning; cancellation → stock/commission release and audit entry.

## Success metrics

- Checkout success rate and time-to-confirm.
- Dispatch time (booking created → partner accepted) and offer expiry rate.
- On-time delivery %, stale-GPS minutes per trip, cancellation reasons.
- Gross merchandise value, average order value by tier, freight revenue per km.
- Partner acceptance rate, utilisation, payout cycle time.
- Support first-response and resolution time.

## Non-goals for v1

Multi-tenant white-labelling, route optimisation, warehouse robotics, international tax, driver chat, in-app wallet top-ups, and marketplace onboarding of third-party sellers.
