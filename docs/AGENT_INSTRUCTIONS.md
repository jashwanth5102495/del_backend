# Agent instructions

Read `PROJECT_MEMORY.md` first, then the blueprint and architecture. This file is the working agreement for future agents.

## Commands

```bash
pnpm install
pnpm dev:api | dev:admin | dev:customer | dev:partner
pnpm build | build:api | build:admin
pnpm typecheck            # turbo across packages/apps
pnpm test                 # API vitest suite
pnpm db:generate | db:migrate | db:seed | db:reset
```

Per-package checks:

```bash
npx tsc --noEmit && npx vitest run
cd super-admin && npx tsc -b && npx vite build
cd customer-app && npx tsc --noEmit
cd partner-app && npx tsc --noEmit
```

Prisma CLI does not discover the root `.env` from the schema location. Pass `DATABASE_URL` inline or add `prisma.config.ts`.

## Conventions

- TypeScript strict everywhere; no `any` in shared contracts; prefer discriminated unions and typed DTOs.
- API is CommonJS + `tsup`, bundling `@flp/*` TS packages; shared packages export source (`main`/`types` point to `src`).
- Validate every request body/params/query with Zod in `packages/shared-validation`; reuse the same schema on clients where practical.
- Responses use `ok`/`created`/`paginated` helpers; errors throw `AppError.*`. Never `res.json` directly in new code.
- Money: integer paise, helpers in `common/money.ts`. Never use floats for amounts.
- Every privileged mutation writes an audit record with before/after.
- Transactions for multi-table writes; no partial checkout/assignment/status transitions.
- Socket events go through `sockets/emitter`; never emit from controllers.
- Dates are ISO strings in DTOs; DB stores UTC.

## Rules that must not be broken

1. One backend. No client-side business rules, pricing, stock decisions or fabricated tracking.
2. Timeline stages only from the API (`TrackingEvent`); clients render, never append.
3. Integration adapters fail closed with `INTEGRATION_NOT_CONFIGURED`; no fake success.
4. Secrets never in client bundles, logs or chat. Use `.env` locally; never commit it.
5. Do not weaken auth, OTP, signature verification, ownership checks or rate limits to make a test pass.
6. Do not run destructive DB commands against a real database unless explicitly asked.
7. Preserve the documented money `Int` ceiling until a planned migration to `BigInt`.

## Adding a backend module

1. Add/extend Prisma models, run `prisma validate`, generate a migration.
2. Add Zod schemas + DTOs to `packages/shared-*` if the contract is shared.
3. Create `modules/<name>/<name>.routes.ts` + `.service.ts` (+ controller/validation when needed).
4. Mount the router in `src/app.ts`; add permissions to `shared-constants` and seed roles.
5. Add audit entries and socket/notification side effects where relevant.
6. Add unit tests for pure rules; add DB integration tests under `tests/integration` using a disposable database.
7. Update `API_DOCUMENTATION.md`, `MODULE_OWNERSHIP.md`, `CHANGELOG.md`.

## Client changes

- Admin: reuse `components/ui` primitives, `DataTable`, `LiveMap`, `useToast`; permission-gate routes with `RequirePermission`.
- Customer/partner: use `@/components/ui`, API client and stores; never fetch with raw `fetch` except binary downloads/CSV.
- Mobile auth tokens live in Expo SecureStore; never AsyncStorage or logs.
- Partner background location only while a trip is active; stop on terminal states and flush the offline queue.
- Map fallbacks must say that the provider key is missing; never draw invented movement.

## Testing expectations

- Pure logic (pricing, transitions, money, geo, GST) → unit tests.
- Auth/authz and ownership → integration tests against a disposable PostgreSQL.
- Realtime → two Socket.IO clients; verify subscribe authorization, stale states and reconnect.
- Mobile → typecheck plus manual device verification for permissions, background location and push.
- Report exactly what ran. Never claim DB/migrations/realtime/mobile E2E were executed when they were not.

## Environment

Node >= 20, pnpm 10, PostgreSQL 14+, Redis optional. Expo SDK 52; background location requires a development build (not Expo Go). Android maps key is a placeholder in `app.json`.

## Known gaps

See `PROJECT_MEMORY.md` → Open items. Highest priority: provision DB, run integration tests, configure integrations, verify mobile on devices, CI + EAS builds.
