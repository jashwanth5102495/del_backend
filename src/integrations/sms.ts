import { env } from "../config/env";
import { logger } from "../config/logger";

/**
 * Sends transactional SMS through a configured HTTP gateway.
 * Provider-agnostic: SMS_PROVIDER_URL receives { to, message, sender } as JSON
 * with the API key in the Authorization header. When unset in development the
 * message is logged and the OTP is surfaced to the caller instead.
 */
export async function sendSms(to: string, message: string): Promise<boolean> {
  if (!env.SMS_PROVIDER_URL || !env.SMS_API_KEY) {
    logger.warn({ to: `***${to.slice(-4)}` }, "SMS gateway not configured - message not delivered");
    return false;
  }
  try {
    const res = await fetch(env.SMS_PROVIDER_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${env.SMS_API_KEY}` },
      body: JSON.stringify({ to, message, sender: env.SMS_SENDER_ID ?? "FLP" }),
    });
    if (!res.ok) {
      logger.warn({ status: res.status }, "SMS gateway rejected the message");
      return false;
    }
    return true;
  } catch (error) {
    logger.warn({ err: error }, "SMS gateway request failed");
    return false;
  }
}
