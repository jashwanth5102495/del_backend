import { Router } from "express";
import { z } from "zod";
import { asyncHandler } from "../../common/async-handler";
import { authenticate, requireAuth } from "../../middleware/auth";
import { requirePermission } from "../../middleware/permissions";
import { validate } from "../../middleware/validate";
import { businessProfileSchema, documentUploadSchema, idParamSchema, verificationDecisionSchema } from "@flp/shared-validation";
import { created, ok, paginated } from "../../common/api-response";
import { buildMeta } from "../../common/pagination";
import { businessService } from "./business.service";

export const businessRouter = Router();
businessRouter.use(authenticate);

businessRouter.get("/me", asyncHandler(async (req, res) => ok(res, await businessService.mine(requireAuth(req).userId))));
businessRouter.put(
  "/me",
  validate({ body: businessProfileSchema }),
  asyncHandler(async (req, res) => ok(res, await businessService.upsertMine(requireAuth(req).userId, req.body))),
);
businessRouter.post(
  "/:id/documents",
  validate({ params: idParamSchema, body: documentUploadSchema }),
  asyncHandler(async (req, res) => created(res, await businessService.addDocument(requireAuth(req).userId, req.params.id!, req.body))),
);
businessRouter.post(
  "/:id/members",
  validate({
    params: idParamSchema,
    body: z.object({
      email: z.string().email().optional(),
      phone: z.string().regex(/^[6-9]\d{9}$/).optional(),
      role: z.enum(["PURCHASER", "FINANCE", "VIEWER"]),
    }).refine((v) => !!(v.email || v.phone), { message: "Provide an email or phone" }),
  }),
  asyncHandler(async (req, res) => created(res, await businessService.inviteMember(requireAuth(req).userId, req.params.id!, req.body))),
);
businessRouter.delete(
  "/:id/members/:userId",
  validate({ params: z.object({ id: z.string().uuid(), userId: z.string().uuid() }) }),
  asyncHandler(async (req, res) => ok(res, await businessService.removeMember(requireAuth(req).userId, req.params.id!, req.params.userId!))),
);
businessRouter.post(
  "/:id/credit-request",
  validate({
    params: idParamSchema,
    body: z.object({ amountPaise: z.number().int().min(100000), days: z.number().int().min(1).max(120) }),
  }),
  asyncHandler(async (req, res) => created(res, await businessService.requestCredit(requireAuth(req).userId, req.params.id!, req.body.amountPaise, req.body.days))),
);

/* ------------------------------------------------------------------ admin */
businessRouter.get(
  "/",
  requirePermission("businesses:read"),
  asyncHandler(async (req, res) => {
    const page = Number(req.query.page ?? 1);
    const pageSize = Math.min(Number(req.query.pageSize ?? 20), 100);
    const { items, total } = await businessService.list({
      page,
      pageSize,
      search: typeof req.query.search === "string" ? req.query.search : undefined,
      verificationStatus: typeof req.query.verificationStatus === "string" ? req.query.verificationStatus : undefined,
      businessType: typeof req.query.businessType === "string" ? req.query.businessType : undefined,
    });
    return paginated(res, items, buildMeta(page, pageSize, total));
  }),
);
businessRouter.get("/:id", requirePermission("businesses:read"), validate({ params: idParamSchema }), asyncHandler(async (req, res) => ok(res, await businessService.get(req.params.id!))));
businessRouter.get(
  "/:id/orders",
  requirePermission("orders:read"),
  validate({ params: idParamSchema }),
  asyncHandler(async (req, res) => ok(res, await businessService.orders(req.params.id!))),
);
businessRouter.post(
  "/:id/verify",
  requirePermission("businesses:verify"),
  validate({ params: idParamSchema, body: verificationDecisionSchema }),
  asyncHandler(async (req, res) => ok(res, await businessService.verify(req.params.id!, req.body.action, req.body.note, requireAuth(req).userId))),
);
businessRouter.post(
  "/:id/credit-decision",
  requirePermission("businesses:verify"),
  validate({
    params: idParamSchema,
    body: z.object({ action: z.enum(["APPROVE", "REJECT"]), limitPaise: z.number().int().min(0), days: z.number().int().min(0).max(120) }),
  }),
  asyncHandler(async (req, res) => ok(res, await businessService.reviewCredit(req.params.id!, req.body.action, req.body.limitPaise, req.body.days, requireAuth(req).userId))),
);
