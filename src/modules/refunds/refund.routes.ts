import { Router } from "express";
import { asyncHandler } from "../../common/async-handler";
import { authenticate, requireAuth } from "../../middleware/auth";
import { requirePermission } from "../../middleware/permissions";
import { validate } from "../../middleware/validate";
import { refundSchema } from "@flp/shared-validation";
import { created, ok, paginated } from "../../common/api-response";
import { buildMeta } from "../../common/pagination";
import { refundService } from "./refund.service";

export const refundRouter = Router();
refundRouter.use(authenticate, requirePermission("refunds:write"));

refundRouter.get("/", asyncHandler(async (req, res) => {
  const page = Number(req.query.page ?? 1);
  const pageSize = Math.min(Number(req.query.pageSize ?? 20), 100);
  const { items, total } = await refundService.list({
    page,
    pageSize,
    status: typeof req.query.status === "string" ? req.query.status : undefined,
  });
  return paginated(res, items, buildMeta(page, pageSize, total));
}));

refundRouter.post("/", validate({ body: refundSchema }), asyncHandler(async (req, res) =>
  created(res, await refundService.create(requireAuth(req).userId, req.body)),
));
