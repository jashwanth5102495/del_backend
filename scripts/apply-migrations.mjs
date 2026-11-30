/**
 * Applies pending SQL migrations through node-postgres.
 *
 * `prisma migrate deploy` needs Prisma's native schema engine, which cannot
 * reach some local-only database setups. Production keeps using
 * `prisma migrate deploy`; this script exists for local development only.
 *
 *   node scripts/apply-migrations.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const migrationsDir = path.join(root, "prisma", "migrations");
const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error("DATABASE_URL is required");
  process.exit(1);
}

const client = new pg.Client({ connectionString });
await client.connect();

await client.query(`
  CREATE TABLE IF NOT EXISTS "_prisma_migrations" (
    id varchar(36) PRIMARY KEY NOT NULL,
    checksum varchar(64) NOT NULL,
    finished_at timestamptz,
    migration_name varchar(255) NOT NULL,
    logs text,
    rolled_back_at timestamptz,
    started_at timestamptz NOT NULL DEFAULT now(),
    applied_steps_count integer NOT NULL DEFAULT 0
  )
`);

const applied = new Set(
  (await client.query(`SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL`)).rows.map(
    (row) => row.migration_name,
  ),
);

const folders = fs
  .readdirSync(migrationsDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();

for (const name of folders) {
  if (applied.has(name)) {
    console.log(`already applied: ${name}`);
    continue;
  }
  const sql = fs.readFileSync(path.join(migrationsDir, name, "migration.sql"), "utf8");
  const { rows } = await client.query(
    `INSERT INTO "_prisma_migrations" (id, checksum, migration_name, started_at) VALUES (gen_random_uuid()::text, 'local', $1, now()) RETURNING id`,
    [name],
  );
  await client.query(sql);
  await client.query(`UPDATE "_prisma_migrations" SET finished_at = now(), applied_steps_count = 1 WHERE id = $1`, [
    rows[0].id,
  ]);
  console.log(`applied: ${name}`);
}

await client.query(`DELETE FROM "_prisma_migrations" WHERE checksum = 'local' AND finished_at IS NULL`);
await client.end();
console.log("migrations up to date");
