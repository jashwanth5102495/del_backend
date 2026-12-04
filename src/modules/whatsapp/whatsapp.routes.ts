/**
 * WhatsApp admin routes — super-admin only.
 *
 * GET  /api/v1/admin/whatsapp/status   → { status, qr? }
 * POST /api/v1/admin/whatsapp/logout   → disconnect + clear session
 */
import { Router } from "express";
import { authenticate } from "../../middleware/auth";
import { requirePermission } from "../../middleware/permissions";
import { asyncHandler } from "../../common/async-handler";
import { getWhatsAppStatus, getWhatsAppQr, logoutWhatsApp, initWhatsApp } from "../../integrations/whatsapp";
import { requestOtp } from "../../utils/otp";
import { logger } from "../../config/logger";

const router = Router();
router.use(authenticate);

/** Returns current status and QR code (as base64 PNG data-URL) if waiting. */
router.get("/status", requirePermission("admin.whatsapp"), (req, res) => {
  logger.info({ requestId: req.requestId }, "wa status: requested");
  const status = getWhatsAppStatus();
  const qr = getWhatsAppQr();
  logger.info({ status, qrLength: qr?.length ?? 0 }, "wa status: computed");
  res.setHeader("Cache-Control", "no-store");
  res.json({ status, qr: qr ?? null });
});

/** Trigger a fresh reconnect (e.g. after a failed scan). */
router.post(
  "/reconnect",
  requirePermission("admin.whatsapp"),
  asyncHandler(async (_req, res) => {
    void initWhatsApp();
    res.json({ ok: true });
  }),
);

/** Send a real OTP over WhatsApp so the gateway can be smoke-tested. */
router.post(
  "/test-otp",
  requirePermission("admin.whatsapp"),
  asyncHandler(async (req, res) => {
    const phone = String(req.body?.phone ?? "").replace(/\D/g, "");
    if (phone.length < 7) {
      res.status(400).json({ success: false, error: { code: "VALIDATION_ERROR", message: "Enter a phone number" } });
      return;
    }
    const result = await requestOtp(phone, "LOGIN", req.body?.countryCode ? String(req.body.countryCode) : undefined);
    res.json({ ok: true, ...result });
  }),
);

/** Logout: wipe credentials and disconnect. */
router.post(
  "/logout",
  requirePermission("admin.whatsapp"),
  asyncHandler(async (_req, res) => {
    await logoutWhatsApp();
    res.json({ ok: true });
  }),
);

export { router as whatsappAdminRouter };
