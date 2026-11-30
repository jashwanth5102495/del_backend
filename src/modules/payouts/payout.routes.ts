import { Router } from "express";
import { asyncHandler } from "../../common/async-handler";
import { authenticate, requireAuth } from "../../middleware/auth";
import { requirePermission } from "../../middleware/permissions";
import { validate } from "../../middleware/validate";
import { payoutDecisionSchema } from "@flp/shared-validation";
import { ok, paginated } from "../../common/api-response";
import { buildMeta } from "../../common/pagination";
import { payoutService } from "./payout.service";

export const payoutRouter = Router();
payoutRouter.use(authenticate, requirePermission("payouts:read"));

payoutRouter.get("/", asyncHandler(async (req, res) => {
  const page = Number(req.query.page ?? 1);
  const pageSize = Math.min(Number(req.query.pageSize ?? 20), 100);
  const { items, total } = await payoutService.list({
    page,
    pageSize,
    status: typeof req.query.status === "string" ? req.query.status : undefined,
  });
  return paginated(res, items, buildMeta(page, pageSize, total));
}));

payoutRouter.get("/summary", asyncHandler(async (_req, res) => ok(res, await payoutService.summary())));

payoutRouter.post(
  "/:id/decision",
  requirePermission("payouts:write"),
  validate({ body: payoutDecisionSchema }),
  asyncHandler(async (req, res) =>
    ok(res, await payoutService.decide(req.params.id!, req.body.action, requireAuth(req).userId, req.body.reference, req.body.note)),
  ),
);
