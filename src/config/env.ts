import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";
import { z } from "zod";

/** Load the nearest .env walking up from the compiled/executed file location. */
function loadEnv(): void {
  let dir = __dirname;
  for (let i = 0; i < 7; i += 1) {
    const candidate = path.join(dir, ".env");
    if (fs.existsSync(candidate)) {
      dotenv.config({ path: candidate });
      return;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  const cwdEnv = path.join(process.cwd(), ".env");
  if (fs.existsSync(cwdEnv)) dotenv.config({ path: cwdEnv });
}

loadEnv();

/**
 * Railway MinIO template injects:
 *   MINIO_ENDPOINT  (e.g. "minio.railway.internal" or public URL)
 *   MINIO_API_PORT  (default 9000)
 *   MINIO_ROOT_USER
 *   MINIO_ROOT_PASSWORD
 *
 * Map these into the S3_* vars our schema expects, so the rest of the app
 * needs no changes when MinIO is added to the project.
 */
function applyMinioAliases(): void {
  const endpoint = process.env.MINIO_ENDPOINT;
  const port = process.env.MINIO_API_PORT ?? "9000";
  const user = process.env.MINIO_ROOT_USER;
  const password = process.env.MINIO_ROOT_PASSWORD;

  if (endpoint && user && password) {
    // Build the full HTTP endpoint URL if it's a bare hostname
    const endpointUrl = endpoint.startsWith("http") ? endpoint : `http://${endpoint}:${port}`;
    process.env.S3_ENDPOINT = process.env.S3_ENDPOINT ?? endpointUrl;
    process.env.S3_ACCESS_KEY_ID = process.env.S3_ACCESS_KEY_ID ?? user;
    process.env.S3_SECRET_ACCESS_KEY = process.env.S3_SECRET_ACCESS_KEY ?? password;
    process.env.S3_REGION = process.env.S3_REGION ?? "us-east-1";      // MinIO ignores region but SDK requires one
    process.env.S3_BUCKET = process.env.S3_BUCKET ?? "rivo";           // default bucket name
  }
}

applyMinioAliases();

const bool = (fallback: boolean) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === "" ? fallback : v === "true" || v === "1"));

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  API_PORT: z.coerce.number().int().default(4000),
  API_BASE_URL: z.string().default("http://localhost:4000"),
  API_VERSION: z.string().default("v1"),
  CORS_ORIGINS: z.string().default("http://localhost:5173,http://localhost:8081"),
  DATABASE_URL: z.string().default("postgresql://flp:flp_password@localhost:5432/food_logistics?schema=public"),
  REDIS_URL: z.string().optional(),
  JWT_ACCESS_SECRET: z.string().default("development-only-secret-change-in-production-please"),
  JWT_ACCESS_TTL: z.string().default("15m"),
  JWT_REFRESH_TTL_DAYS: z.coerce.number().int().default(30),
  PASSWORD_RESET_TTL_MINUTES: z.coerce.number().int().default(30),
  OTP_DEBUG_RETURN: bool(false),
  ENCRYPTION_KEY: z.string().optional(),
  RAZORPAY_KEY_ID: z.string().optional(),
  RAZORPAY_KEY_SECRET: z.string().optional(),
  RAZORPAY_WEBHOOK_SECRET: z.string().optional(),
  S3_REGION: z.string().default("ap-south-1"),
  S3_BUCKET: z.string().optional(),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  S3_ENDPOINT: z.string().optional(),
  S3_PUBLIC_BASE_URL: z.string().optional(),
  FIREBASE_PROJECT_ID: z.string().optional(),
  FIREBASE_CLIENT_EMAIL: z.string().optional(),
  FIREBASE_PRIVATE_KEY: z.string().optional(),
  GOOGLE_MAPS_API_KEY: z.string().optional(),
  SMS_PROVIDER_URL: z.string().url().optional(),
  SMS_API_KEY: z.string().optional(),
  SMS_SENDER_ID: z.string().max(12).optional(),
  PLATFORM_COMMISSION_PERCENT: z.coerce.number().default(12),
  DEFAULT_GST_PERCENT: z.coerce.number().default(5),
  LOGISTICS_GST_PERCENT: z.coerce.number().default(18),
  DEFAULT_PLATFORM_FEE_PAISE: z.coerce.number().int().default(1500),
  DISPATCH_OFFER_TTL_SECONDS: z.coerce.number().int().default(90),
  LOCATION_STALE_SECONDS: z.coerce.number().int().default(120),
})

export type Env = z.infer<typeof schema>;

function parseEnv(): Env {
  // Treat empty strings as unset so optional integrations stay disabled.
  const cleaned = Object.fromEntries(
    Object.entries(process.env).map(([key, value]) => [key, value === "" ? undefined : value]),
  );
  const parsed = schema.safeParse(cleaned);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid environment configuration: ${issues}`);
  }
  const value = parsed.data;
  if (value.NODE_ENV === "production") {
    if (value.JWT_ACCESS_SECRET.includes("development-only")) {
      throw new Error("JWT_ACCESS_SECRET must be set to a strong unique value in production");
    }
    if (!value.REDIS_URL) {
      throw new Error("REDIS_URL is required in production (OTP, tracking cache and Socket.IO fanout)");
    }
  }
  return value;
}

export const env: Env = parseEnv();

export const isProduction = env.NODE_ENV === "production";
export const isTest = env.NODE_ENV === "test";
export const isDevelopment = env.NODE_ENV === "development";

export const corsOrigins = env.CORS_ORIGINS.split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

export const featureFlags = {
  onlinePayments: Boolean(env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET),
  objectStorage: Boolean(env.S3_BUCKET && env.S3_ACCESS_KEY_ID && env.S3_SECRET_ACCESS_KEY),
  pushNotifications: Boolean(env.FIREBASE_PROJECT_ID && env.FIREBASE_CLIENT_EMAIL && env.FIREBASE_PRIVATE_KEY),
  maps: Boolean(env.GOOGLE_MAPS_API_KEY),
  redis: Boolean(env.REDIS_URL),
};
