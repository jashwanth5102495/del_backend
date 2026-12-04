import bcrypt from "bcryptjs";
import { randomInt } from "node:crypto";
import { OTP_LENGTH } from "@flp/shared-constants";
import { cache } from "../config/redis";
import { env } from "../config/env";
import { AppError } from "../common/errors";
import { logger } from "../config/logger";
import { sendWhatsAppMessage } from "../integrations/whatsapp";
import { decryptString, encryptString } from "./encryption";
import { timingSafeEqualString } from "./jwt";

const OTP_TTL_SECONDS = 300;
const MAX_VERIFY_ATTEMPTS = 5;
const OTP_KEY = (phone: string, purpose: string) => `otp:${purpose}:${phone}`;
const ATTEMPT_KEY = (phone: string, purpose: string) => `otp:attempts:${purpose}:${phone}`;

export function generateOtp(): string {
  return String(randomInt(100000, 999999)).padStart(OTP_LENGTH, "0");
}

/** Fallback dial code used when the app does not send one. */
const DEFAULT_COUNTRY_CODE = process.env.WHATSAPP_DEFAULT_COUNTRY_CODE ?? "91";

/** Build the full international number WhatsApp expects (no +, no spaces). */
export function toWhatsAppNumber(phone: string, countryCode?: string): string {
  const digits = phone.replace(/\D/g, "");
  if (phone.trim().startsWith("+")) return digits;
  const cc = (countryCode ?? DEFAULT_COUNTRY_CODE).replace(/\D/g, "");
  // Already carries the dial code (e.g. 971501234567).
  if (digits.startsWith(cc) && digits.length > cc.length + 6) return digits;
  return `${cc}${digits}`;
}

/**
 * Generates an OTP and delivers it over WhatsApp through the linked Baileys
 * session. If the gateway is not linked the request fails loudly instead of
 * pretending a code was sent — the super admin has to scan the QR first.
 */
export async function requestOtp(
  phone: string,
  purpose: string,
  countryCode?: string,
): Promise<{ expiresInSeconds: number; channel: "whatsapp"; delivered: boolean; devOtp?: string }> {
  const cooldownKey = `otp:cooldown:${purpose}:${phone}`;
  const cooling = await cache.get(cooldownKey);
  if (cooling) throw AppError.tooManyRequests("Please wait before requesting another code");

  const otp = generateOtp();
  const codeHash = await bcrypt.hash(otp, 8);
  await cache.set(OTP_KEY(phone, purpose), JSON.stringify({ codeHash }), OTP_TTL_SECONDS);
  await cache.set(cooldownKey, "1", 30);
  await cache.del(ATTEMPT_KEY(phone, purpose));

  logger.info({ phone: `***${phone.slice(-4)}`, purpose }, "OTP generated");
  const delivered = await sendWhatsAppMessage(
    toWhatsAppNumber(phone, countryCode),
    `Your RIVO verification code is *${otp}*. It expires in 5 minutes. Do not share this with anyone.`,
  );

  if (!delivered) {
    await cache.del(OTP_KEY(phone, purpose));
    await cache.del(cooldownKey);
    throw new AppError(
      503,
      "SERVICE_UNAVAILABLE",
      "WhatsApp is not connected yet. Ask the super admin to scan the QR under OTP Connection, then try again.",
    );
  }

  return {
    expiresInSeconds: OTP_TTL_SECONDS,
    channel: "whatsapp",
    delivered: true,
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
