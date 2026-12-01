#!/bin/sh
# Run migrations and seed, then start the server.
# Seed uses upsert so it's safe to run on every deploy.
echo "Running database migrations..."
pnpm prisma migrate deploy
echo "Seeding database..."
pnpm db:seed
echo "Starting server..."
exec node dist/server.js
