import { Router } from "express";
import { z } from "zod";
import { asyncHandler } from "../../common/async-handler";
import { authenticate, requireAuth } from "../../middleware/auth";
import { requirePermission } from "../../middleware/permissions";
import { validate } from "../../middleware/validate";
import { idParamSchema, quotationRequestSchema, quotationRespondSchema } from "@flp/shared-validation";
import { created, ok, paginated } from "../../common/api-response";
import { buildMeta } from "../../common/pagination";
import { quotationService } from "./quotation.service";

export const quotationRouter = Router();
quotationRouter.use(authenticate);

quotationRouter.get("/", asyncHandler(async (req, res) => {
  const auth = requireAuth(req);
  const isStaff = auth.permissions.includes("quotations:read");
  const page = Number(req.query.page ?? 1);
  const pageSize = Math.min(Number(req.query.pageSize ?? 20), 100);
  const { items, total } = await quotationService.list({
    userId: auth.userId,
    isStaff,
    status: typeof req.query.status === "string" ? req.query.status : undefined,
    page,
    pageSize,
  });
  return paginated(res, items, buildMeta(page, pageSize, total));
}));

quotationRouter.post("/", validate({ body: quotationRequestSchema }), asyncHandler(async (req, res) =>
  created(res, await quotationService.request(requireAuth(req).userId, req.body)),
));

quotationRouter.post(
  "/:id/respond",
  requirePermission("quotations:write"),
  validate({ params: idParamSchema, body: quotationRespondSchema }),
  asyncHandler(async (req, res) => ok(res, await quotationService.respond(req.params.id!, requireAuth(req).userId, req.body))),
);

quotationRouter.post(
  "/:id/accept",
  validate({ params: idParamSchema }),
  asyncHandler(async (req, res) => ok(res, await quotationService.accept(req.params.id!, requireAuth(req).userId))),
);

quotationRouter.post(
  "/:id/reject",
  validate({ params: idParamSchema }),
  asyncHandler(async (req, res) => ok(res, await quotationService.reject(req.params.id!, requireAuth(req).userId))),
);

export const quotationRejectSchema = z.object({});
