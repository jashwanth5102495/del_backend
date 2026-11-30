import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { asyncHandler } from "../../common/async-handler";
import { authenticate, requireAuth } from "../../middleware/auth";
import { requirePermission } from "../../middleware/permissions";
import { validate } from "../../middleware/validate";
import { created, ok, paginated } from "../../common/api-response";
import { buildMeta } from "../../common/pagination";
import { idParamSchema } from "@flp/shared-validation";
import { paymentService } from "./payment.service";
import { AppError } from "../../common/errors";

export const paymentRouter = Router();

/**
 * Webhooks must read the raw body (Express json parser keeps it on req.rawBody)
 * so the HMAC can be verified exactly as Razorpay signed it.
 */
paymentRouter.post(
  "/razorpay/webhook",
  asyncHandler(async (req: Request, res: Response) => {
    const raw = (req as Request & { rawBody?: Buffer }).rawBody;
    if (!raw) throw AppError.badRequest("Raw body unavailable");
    return ok(res, await paymentService.handleWebhook(raw, req.header("x-razorpay-signature") ?? undefined));
  }),
);

paymentRouter.use(authenticate);

paymentRouter.post(
  "/razorpay/create",
  validate({ body: z.object({ orderId: z.string().uuid().optional(), bookingId: z.string().uuid().optional() }) }),
  asyncHandler(async (req, res) => created(res, await paymentService.createOnlinePayment(requireAuth(req).userId, req.body))),
);

paymentRouter.post(
  "/razorpay/verify",
  validate({
    body: z.object({
      paymentId: z.string().uuid(),
      razorpayPaymentId: z.string().min(4),
      signature: z.string().min(10),
    }),
  }),
  asyncHandler(async (req, res) => ok(res, await paymentService.verifyCheckout(requireAuth(req).userId, req.body))),
);

paymentRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    const auth = requireAuth(req);
    const page = Number(req.query.page ?? 1);
    const pageSize = Math.min(Number(req.query.pageSize ?? 20), 100);
    const { items, total } = await paymentService.list({
      userId: auth.userId,
      isStaff: auth.permissions.includes("payments:read"),
      page,
      pageSize,
      status: typeof req.query.status === "string" ? req.query.status : undefined,
      method: typeof req.query.method === "string" ? req.query.method : undefined,
      search: typeof req.query.search === "string" ? req.query.search : undefined,
    });
    return paginated(res, items, buildMeta(page, pageSize, total));
  }),
);

paymentRouter.get("/:id", validate({ params: idParamSchema }), asyncHandler(async (req, res) => {
  const auth = requireAuth(req);
  return ok(res, await paymentService.get(req.params.id!, auth.userId, auth.permissions.includes("payments:read")));
}));

paymentRouter.post(
  "/cod/collect",
  requirePermission("payments:write"),
  validate({ body: z.object({ orderId: z.string().uuid().optional(), bookingId: z.string().uuid().optional() }) }),
  asyncHandler(async (req, res) => ok(res, await paymentService.markCodCollected(requireAuth(req).userId, req.body))),
);

paymentRouter.post(
  "/:id/reconcile",
  requirePermission("payments:write"),
  validate({ params: idParamSchema }),
  asyncHandler(async (req, res) => ok(res, await paymentService.reconcile(req.params.id!, requireAuth(req).userId))),
);
