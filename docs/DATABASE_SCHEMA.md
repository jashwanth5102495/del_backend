# Database schema

PostgreSQL via Prisma. Canonical schema: `prisma/schema.prisma`. Initial migration: `prisma/migrations/20260101000000_init/migration.sql` (2015 lines, generated with `prisma migrate diff` from the schema). Seed: `prisma/seed.ts`.

**70 models** across identity, commerce, logistics, finance, engagement and platform concerns.

## Conventions

- Primary keys are UUID strings (`@db.Uuid`), generated in the API.
- Every table has `createdAt`; mutable business tables have `updatedAt`.
- Soft delete uses `deletedAt` on users and catalogue rows; never hard-delete financial records.
- **Money is `Int` paise** (₹1 = 100). Documented ceiling ≈ ₹2.14 crore per single amount (PostgreSQL INTEGER). Use `BigInt` before high-value freight.
- Enums mirror `packages/shared-types`; changing an enum requires migration + shared-types + validation updates.
- JSONB is used only for flexible payloads (`Setting.value`, product `attributes`, audit before/after).

## Domain map

### Identity & access
`User`, `Role`, `Permission`, `UserRole`, `RolePermission`, `RefreshToken`, `PasswordResetToken`, `OtpCode`, `AuditLog`, `IdempotencyKey`.
- `User` holds account type (`INDIVIDUAL`/`BUSINESS`/`FACTORY`), status, hashed password (staff), verification flags.
- `RefreshToken.tokenHash` unique, `familyId` for reuse revocation, `revokedAt`, expiry.
- `OtpCode` stores hashed code, purpose, attempts, expiry; never plaintext in production.
- `AuditLog` records actor, action, entity, before/after JSON, IP, request ID.

### Customers & businesses
`CustomerProfile`, `Address`, `Business`, `BusinessDocument`, `BusinessMember`, `BusinessCreditAccount`.
- `Address` is snapshotted onto orders so later edits never rewrite history.
- `Business` has `verificationStatus`, GSTIN/PAN, `creditLimitPaise`; `BusinessMember` roles OWNER/PURCHASER/FINANCE/VIEWER.
- `BusinessCreditAccount` tracks limit, used, due days and status.

### Partners & fleet
`PartnerProfile`, `PartnerDocument`, `PartnerBankAccount`, `PartnerAvailability`, `VehicleCategory`, `Vehicle`, `ServiceArea`.
- Partner status: `REGISTERED → PENDING_VERIFICATION → VERIFIED` or `REJECTED/SUSPENDED`.
- `Vehicle` unique `registrationNumber`, category FK, capacity, `verificationStatus`.
- `VehicleCategory` carries fare components (base, per km, per kg, minimum, loading, waiting) + refrigeration flag.
- Bank accounts store masked/encrypted details; only last four digits returned.

### Catalogue & inventory
`ProductCategory`, `Brand`, `Product`, `ProductImage`, `ProductVariant`, `ProductPrice`, `Warehouse`, `WarehouseStaff`, `Inventory`, `InventoryBatch`, `StockMovement`.
- `ProductPrice` unique per `(productId, tier, minQty)`; tiers RETAIL/WHOLESALE/BULK/FACTORY.
- `Inventory` unique `(productId, warehouseId)` with `onHandQty`, `reservedQty`, `reorderLevel`; available = on-hand − reserved.
- `StockMovement` is the append-only ledger: RECEIPT, ISSUE, TRANSFER_IN/OUT, ADJUSTMENT, RESERVATION_RELEASE.
- `InventoryBatch` supports expiry-aware stock.

### Cart & commerce orders
`Cart`, `CartItem`, `Coupon`, `CouponRedemption`, `Order`, `OrderItem`, `OrderStatusHistory`, `Shipment`, `ShipmentItem`, `ReturnRequest`, `RecurringOrder`.
- `Order` snapshots address, pricing totals, payment status; `orderNumber` unique.
- `Shipment` groups items per warehouse/partner and links an optional `TransportBooking`.
- `CouponRedemption` unique per coupon+user/order prevents reuse.
- `RecurringOrder` stores cadence; auto-creation intentionally disabled (see decision log).

### Transport logistics
`TransportBooking`, `CargoDetail`, `BookingStop`, `DriverAssignment`, `Trip`, `TripStatusHistory`, `TrackingLocation`, `TrackingEvent`, `ProofOfDelivery`, `TransportQuotation`.
- `BookingStop` sequence/type (PICKUP, STOP, DROPOFF), coordinates, sealed `otpHash` for pickup/drop-off.
- `DriverAssignment` records offers (PENDING/ACCEPTED/REJECTED/EXPIRED) and the assigned vehicle.
- `Trip` one per active booking, with started/completed timestamps.
- `TrackingLocation` is the periodic GPS record (lat/lng/heading/speed/accuracy/recordedAt); high volume — plan retention.
- `TrackingEvent` is the timeline (stage enum, title, description, actor); unique stage per booking via append-once logic.
- `ProofOfDelivery` stores receiver name, optional photo URL, notes and verification flag.

### Finance
`Payment`, `Refund`, `Invoice`, `InvoiceLine`, `Commission`, `PartnerWallet`, `PartnerWalletTransaction`, `Payout`, `TaxConfiguration`.
- Payment methods COD/RAZORPAY/BANK_TRANSFER/CREDIT_ACCOUNT; statuses PENDING→AUTHORIZED→CAPTURED→REFUNDED/PARTIALLY_REFUNDED.
- Provider IDs and webhook events are stored for reconciliation; `paymentNumber` unique.
- `Commission` ties booking/partner with commission, partner earning and settlement status.
- Wallet balance/pending/lifetime are updated transactionally with `PartnerWalletTransaction` entries.
- Invoice lines snapshot HSN/SAC, quantity, unit price and tax.

### Engagement & platform
`Notification`, `DeviceToken`, `Review`, `SupportTicket`, `SupportMessage`, `Setting`.
- One review per completed order/booking enforced in service.
- Support tickets have category/priority/status and internal messages.
- `Setting` stores `platform.config` (commission %, GST rates, fees, offer TTL, stale threshold).

## Key invariants

1. Stock cannot go negative; reservations are released on cancellation/failure.
2. Only one ACCEPTED assignment per booking; offers expire.
3. Only the assigned partner or staff with permissions can transition a booking.
4. OTP-gated transitions (`LOADED`, `DELIVERED`) require the customer-issued code when a hash exists.
5. Money fields are integers; amounts are computed server-side and never trusted from clients.
6. Financial rows (payments, invoices, commissions, payouts) are never hard-deleted.
7. Status changes append history and audit records.

## Migration workflow

```bash
DATABASE_URL=... npx prisma validate
DATABASE_URL=... npx prisma migrate dev --name <change>
DATABASE_URL=... npx prisma migrate deploy   # production
DATABASE_URL=... npx prisma db seed
```

Prisma CLI looks for `.env` next to the schema; from the repo root pass `DATABASE_URL` inline or add `prisma.config.ts`. The initial migration was generated without a live database via `prisma migrate diff`.
