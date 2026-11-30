# Module ownership

| Domain | Backend module(s) | Primary screens | Notes |
| --- | --- | --- | --- |
| Auth/session | `modules/auth`, `middleware/auth`, `middleware/permissions` | Admin login; customer/partner OTP screens | Refresh rotation + DB-rehydrated permissions |
| Staff & roles | `modules/staff`, `modules/roles` | `/staff`, `/roles` | Super Admin cannot be stripped via API |
| Customers | `modules/customers`, `address.service` | `/customers`, customer `/addresses` | Address snapshots on orders |
| Businesses | `modules/businesses` | `/businesses`, customer `/business` | Verification + credit decisions |
| Partners & fleet | `modules/partners`, `modules/vehicles` | `/partners`, `/vehicles`, partner onboarding/profile | Documents, suspension, vehicle verification |
| Catalogue | `modules/products`, `modules/categories` | `/products`, `/categories`, customer catalogue/product | Tier price filtering by viewer |
| Inventory | `modules/inventory`, `modules/warehouses` | `/inventory`, `/warehouses` | Stock ledger, reservation release |
| Cart & promotions | `modules/cart`, `modules/promotions` | Cart/checkout; `/promotions` | Coupons evaluated server-side |
| Orders | `modules/orders` (+ `order.mapper`, validation) | `/orders`, `/orders/:id`; customer orders/checkout | Lifecycle, cancellation, linkage to booking |
| Bookings | `modules/bookings`, `modules/pricing` | `/bookings`, `/bookings/:id`; customer booking/tracking | State machine + OTP + fare engine |
| Dispatch | `modules/dispatch` | `/dispatch`; partner offers | Offers expire; manual override |
| Tracking | `modules/tracking`, `sockets/*` | `/tracking`; customer booking tracking; partner trip | No fabricated coordinates; stale flags |
| Quotations | `modules/quotations` | `/quotations`; customer quotations | Accept creates/continues booking flow |
| Payments/refunds | `modules/payments`, `modules/refunds`, `integrations/razorpay` | `/payments`; checkout method selection | Webhook signature verification |
| Commission/payouts | `modules/commissions`, `modules/payouts` | `/payouts`; partner earnings | Wallet + payout decisions |
| Invoices | `modules/invoices` | `/invoices`; order PDF | GST lines + PDFKit |
| Notifications | `modules/notifications`, `integrations/fcm` | `/notifications`; inbox in apps | Push optional, in-app always stored |
| Support | `modules/support` | `/support`; customer support | Internal notes staff-only |
| Reports | `modules/reports` | `/reports`, dashboard | CSV exports |
| Settings/audit | `modules/settings`, `middleware/audit` | `/settings` | Config cache invalidated on write |
| Uploads | `modules/uploads`, `integrations/s3` | Document/photo actions | Fails closed without S3 |
| Shared contracts | `packages/shared-types`, `shared-constants`, `shared-validation`, `api-client` | All clients | Change contracts first, then implementations |

## File layout inside a backend module

Core modules use: `*.routes.ts`, `*.controller.ts`, `*.service.ts`, `*.validation.ts`, `*.mapper.ts`, `*.types.ts` (where relevant). Secondary modules may have only routes + service (+ controller/validation when request shaping is nontrivial). This deviation is intentional and documented in `PROJECT_MEMORY.md`.

## Ownership rules

- A module owns its Prisma writes; other modules call its service, never its repository directly.
- Cross-module side effects use services inside one transaction (e.g. orders → inventory → booking).
- Socket emission happens in services via `sockets/emitter`, after successful writes.
- Notifications are triggered by services, not controllers.
- Clients own presentation only; totals, eligibility, transitions and permissions are API-owned.
