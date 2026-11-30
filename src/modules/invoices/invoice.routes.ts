import { Router } from "express";
import { asyncHandler } from "../../common/async-handler";
import { authenticate, requireAuth } from "../../middleware/auth";
import { requirePermission } from "../../middleware/permissions";
import { validate } from "../../middleware/validate";
import { idParamSchema } from "@flp/shared-validation";
import { ok, paginated } from "../../common/api-response";
import { buildMeta } from "../../common/pagination";
import { invoiceService } from "./invoice.service";

export const invoiceRouter = Router();
invoiceRouter.use(authenticate);

invoiceRouter.get("/", asyncHandler(async (req, res) => {
  const auth = requireAuth(req);
  const page = Number(req.query.page ?? 1);
  const pageSize = Math.min(Number(req.query.pageSize ?? 20), 100);
  const { items, total } = await invoiceService.list({
    userId: auth.userId,
    isStaff: auth.permissions.includes("invoices:read"),
    page,
    pageSize,
    type: typeof req.query.type === "string" ? req.query.type : undefined,
  });
  return paginated(res, items, buildMeta(page, pageSize, total));
}));

invoiceRouter.get("/:id", validate({ params: idParamSchema }), asyncHandler(async (req, res) => {
  const auth = requireAuth(req);
  return ok(res, await invoiceService.get(req.params.id!, auth.userId, auth.permissions.includes("invoices:read")));
}));

invoiceRouter.get("/:id/pdf", validate({ params: idParamSchema }), asyncHandler(async (req, res) => {
  const auth = requireAuth(req);
  const buffer = await invoiceService.renderPdf(req.params.id!, auth.userId, auth.permissions.includes("invoices:read"));
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename="invoice-${req.params.id}.pdf"`);
  return res.send(buffer);
}));

invoiceRouter.post(
  "/order/:id",
  requirePermission("invoices:write"),
  validate({ params: idParamSchema }),
  asyncHandler(async (req, res) => ok(res, await invoiceService.ensureForOrder(req.params.id!))),
);

invoiceRouter.post(
  "/booking/:id",
  requirePermission("invoices:write"),
  validate({ params: idParamSchema }),
  asyncHandler(async (req, res) => ok(res, await invoiceService.ensureForBooking(req.params.id!))),
);
