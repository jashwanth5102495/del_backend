import crypto from "node:crypto";
import { env, featureFlags } from "../config/env";
import { AppError } from "../common/errors";
import { logger } from "../config/logger";

const API_BASE = "https://api.razorpay.com/v1";

function authHeader(): string {
  return `Basic ${Buffer.from(`${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`).toString("base64")}`;
}

async function call<T>(path: string, init: RequestInit): Promise<T> {
  if (!featureFlags.onlinePayments) {
    throw AppError.integrationNotConfigured("Razorpay online payments");
  }
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      Authorization: authHeader(),
      ...(init.headers as Record<string, string> | undefined),
    },
  });
  const json = (await res.json().catch(() => ({}))) as T & { error?: { description?: string } };
  if (!res.ok) {
    logger.warn({ status: res.status, path }, "razorpay request failed");
    throw new AppError(502, "SERVICE_UNAVAILABLE", json.error?.description ?? "Payment provider rejected the request");
  }
  return json;
}

export interface RazorpayOrder {
  id: string;
  amount: number;
  currency: string;
  receipt: string;
  status: string;
}

export async function createPaymentOrder(input: {
  amountPaise: number;
  receipt: string;
  notes?: Record<string, string>;
}): Promise<RazorpayOrder> {
  return call<RazorpayOrder>("/orders", {
    method: "POST",
    body: JSON.stringify({
      amount: input.amountPaise,
      currency: "INR",
      receipt: input.receipt,
      notes: input.notes ?? {},
      payment_capture: 1,
    }),
  });
}

export interface RazorpayPayment {
  id: string;
  order_id: string;
  status: string;
  amount: number;
  method: string;
  currency: string;
}

export async function fetchPayment(paymentId: string): Promise<RazorpayPayment> {
  return call<RazorpayPayment>(`/payments/${paymentId}`, { method: "GET" });
}

export async function refundPayment(paymentId: string, amountPaise: number, notes?: Record<string, string>) {
  return call<{ id: string; status: string; amount: number }>(`/payments/${paymentId}/refund`, {
    method: "POST",
    body: JSON.stringify({ amount: amountPaise, notes: notes ?? {}, speed: "normal" }),
  });
}

/** Verifies the checkout signature returned by Razorpay Checkout. */
export function verifyCheckoutSignature(input: { orderId: string; paymentId: string; signature: string }): boolean {
  if (!featureFlags.onlinePayments) throw AppError.integrationNotConfigured("Razorpay online payments");
  const expected = crypto
    .createHmac("sha256", env.RAZORPAY_KEY_SECRET as string)
    .update(`${input.orderId}|${input.paymentId}`)
    .digest("hex");
  return timingSafeEqual(expected, input.signature);
}

/** Verifies the x-razorpay-signature header against the raw webhook body. */
export function verifyWebhookSignature(rawBody: Buffer | string, signature: string): boolean {
  if (!env.RAZORPAY_WEBHOOK_SECRET) throw AppError.integrationNotConfigured("Razorpay webhooks");
  const expected = crypto.createHmac("sha256", env.RAZORPAY_WEBHOOK_SECRET).update(rawBody).digest("hex");
  return timingSafeEqual(expected, signature);
}

function timingSafeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}
