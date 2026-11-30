# Deployment

There are four independent repositories:

| Repository | Deploy target | This guide |
| --- | --- | --- |
| `backend` (this repo) | Railway / Docker | below |
| `super-admin` | Vercel / static host | its `README.md` |
| `customer-app` | EAS Build (Android/iOS) | its `README.md` |
| `partner-app` | EAS Build (Android/iOS) | its `README.md` |

This backend is shared by all three clients; they reach it over `https://<api-host>/api/v1` and `wss://<api-host>`. No client has its own server.

## Railway

This repository is self-contained: shared contracts are in `vendor/`, so no monorepo root is required.

1. Create a Railway project and add the **PostgreSQL** and **Redis** plugins.
2. Deploy this repository. `railway.json` selects the `Dockerfile` builder and `/health` check.
3. Set the pre-deploy command to `npx prisma migrate deploy`.

Environment:

```
NODE_ENV=production
DATABASE_URL=${{Postgres.DATABASE_URL}}
REDIS_URL=${{Redis.REDIS_URL}}
JWT_ACCESS_SECRET=<openssl rand -hex 48>
ENCRYPTION_KEY=<openssl rand -hex 32>
CORS_ORIGINS=https://admin.yourdomain.com
API_BASE_URL=https://api.yourdomain.com
RAZORPAY_KEY_ID=...
RAZORPAY_KEY_SECRET=...
RAZORPAY_WEBHOOK_SECRET=...
# optional until configured: S3_*, FIREBASE_*, GOOGLE_MAPS_API_KEY, SMS_*
PLATFORM_COMMISSION_PERCENT=12
DEFAULT_GST_PERCENT=5
```

Production boot fails on purpose if `JWT_ACCESS_SECRET` is the development default or `REDIS_URL` is missing. After the first deploy, seed once:

```bash
railway run pnpm db:seed
```

Seed creates the Super Admin (`admin@foodlogistics.local` / `Admin@12345`). Change it immediately; do not seed demo data into production.

### Checklist

- [ ] Database and Redis variables referenced, not hard-coded.
- [ ] `prisma migrate deploy` runs as pre-deploy.
- [ ] `/health` returns 200 with database `up`.
- [ ] `CORS_ORIGINS` contains the exact super-admin origin.
- [ ] Razorpay webhook is `https://api.yourdomain.com/api/v1/payments/razorpay/webhook`.
- [ ] S3 configured if document/photo uploads are needed.

## Docker

```bash
docker compose up -d postgres redis
docker build -t flp-api .
docker run --env-file .env -p 4000:4000 flp-api
```

## Manual build

```bash
pnpm install --frozen-lockfile
pnpm db:generate
pnpm build
node dist/server.js
```

Health: `GET /health`; metadata: `GET /api/v1/meta`; metrics: `GET /metrics`.

## Clients

- **super-admin:** Vercel, build `pnpm build`, output `dist`, `VITE_API_URL=https://api.yourdomain.com`. Its `vercel.json` includes the SPA rewrite.
- **customer-app / partner-app:** `EXPO_PUBLIC_API_URL=https://api.yourdomain.com npx eas-cli build -p android --profile production` from each repository. Set the Android Maps key and push credentials before store builds.

Never put backend secrets in `VITE_*` or `EXPO_PUBLIC_*`; both are bundled into client code.

## Release order

1. Deploy backend + Postgres/Redis; migrate, seed, confirm `/health`.
2. Deploy super-admin against the API; verify login.
3. Build mobile apps against the same API; test OTP login on devices.
4. Register the Razorpay webhook and restrict the Maps key.
5. Keep a database backup and a rollback image before migrations.
