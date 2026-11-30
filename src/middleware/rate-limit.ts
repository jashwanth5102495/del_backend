import rateLimit from "express-rate-limit";
import { env, isTest } from "../config/env";
import { AppError } from "../common/errors";

const skip = () => isTest || env.NODE_ENV === "development";

const standardOptions = {
  standardHeaders: true as const,
  legacyHeaders: false,
  skip,
  handler: (_req: unknown, _res: unknown, next: (error: Error) => void) => {
    next(AppError.tooManyRequests("Too many requests. Please try again shortly."));
  },
};

/** Broad protection for all API routes. */
export const globalLimiter = rateLimit({
  ...standardOptions,
  windowMs: 60_000,
  limit: 300,
});

/** Credential endpoints: 10 attempts per 15 minutes per IP. */
export const authLimiter = rateLimit({
  ...standardOptions,
  windowMs: 15 * 60_000,
  limit: 10,
});

/** OTP requests: 5 per 15 minutes per IP (per-phone cooldown in the OTP service). */
export const otpLimiter = rateLimit({
  ...standardOptions,
  windowMs: 15 * 60_000,
  limit: 5,
});

/** Mutating endpoints in general. */
export const writeLimiter = rateLimit({
  ...standardOptions,
  windowMs: 60_000,
  limit: 120,
});

/** High-frequency GPS ingest: 4 updates per second sustained per process. */
export const locationLimiter = rateLimit({
  ...standardOptions,
  windowMs: 1000,
  limit: 4,
});
