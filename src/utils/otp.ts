import bcrypt from "bcryptjs";
import { randomInt } from "node:crypto";
import { OTP_LENGTH } from "@flp/shared-constants";
import { cache } from "../config/redis";
import { env } from "../config/env";
import { AppError } from "../common/errors";
import { logger } from "../config/logger";
import { sendSms } from "../integrations/sms";
import { decryptString, encryptString } from "./encryption";
import { timingSafeEqualString } from "./jwt";

const OTP_TTL_SECONDS = 300;
const MAX_VERIFY_ATTEMPTS = 5;
const OTP_KEY = (phone: string, purpose: string) => `otp:${purpose}:${phone}`;
const ATTEMPT_KEY = (phone: string, purpose: string) => `otp:attempts:${purpose}:${phone}`;

export function generateOtp(): string {
  return String(randomInt(100000, 999999)).padStart(OTP_LENGTH, "0");
}

/**
 * Sends an OTP through the SMS adapter. No SMS provider is wired in this
 * environment, so the code is only surfaced when OTP_DEBUG_RETURN is enabled
 * (development). In production the SMS gateway integration must be configured -
 * the API never silently fakes delivery.
 */
export async function requestOtp(phone: string, purpose: string): Promise<{ expiresInSeconds: number; devOtp?: string }> {
  const cooldownKey = `otp:cooldown:${purpose}:${phone}`;
  const cooling = await cache.get(cooldownKey);
  if (cooling) throw AppError.tooManyRequests("Please wait before requesting another code");

  const otp = generateOtp();
  const codeHash = await bcrypt.hash(otp, 8);
  await cache.set(OTP_KEY(phone, purpose), JSON.stringify({ codeHash }), OTP_TTL_SECONDS);
  await cache.set(cooldownKey, "1", 30);
  await cache.del(ATTEMPT_KEY(phone, purpose));

  logger.info({ phone: `***${phone.slice(-4)}`, purpose }, "OTP generated");
  await sendSms(phone, `${otp} is your Food Logistics verification code. It expires in 5 minutes.`);

  return {
    expiresInSeconds: OTP_TTL_SECONDS,
    ...(env.OTP_DEBUG_RETURN && env.NODE_ENV !== "production" ? { devOtp: otp } : {}),
  };
}

export async function verifyOtpCode(phone: string, purpose: string, otp: string): Promise<void> {
  const attempts = Number((await cache.get(ATTEMPT_KEY(phone, purpose))) ?? "0");
  if (attempts >= MAX_VERIFY_ATTEMPTS) {
    throw AppError.tooManyRequests("Too many incorrect codes. Request a new code.");
  }

  const raw = await cache.get(OTP_KEY(phone, purpose));
  if (!raw) throw AppError.badRequest("This code has expired. Request a new one.");
  const { codeHash } = JSON.parse(raw) as { codeHash: string };
  const valid = await bcrypt.compare(otp, codeHash);
  if (!valid) {
    await cache.increment(ATTEMPT_KEY(phone, purpose), OTP_TTL_SECONDS);
    throw AppError.badRequest("Incorrect verification code");
  }
  await cache.del(OTP_KEY(phone, purpose));
  await cache.del(ATTEMPT_KEY(phone, purpose));
}

/**
 * Pickup/delivery OTPs are stored encrypted (never plain text) so that the
 * owning customer can be shown the code again, while drivers can only verify it.
 */
export function sealOperationalOtp(otp: string): string {
  return encryptString(otp);
}

export function verifyOperationalOtp(otp: string, sealed: string | null | undefined): boolean {
  if (!sealed) return false;
  try {
    return timingSafeEqualString(decryptString(sealed), otp);
  } catch {
    return false;
  }
}

export function generateOperationalOtp(): string {
  return String(randomInt(1000, 9999));
}
