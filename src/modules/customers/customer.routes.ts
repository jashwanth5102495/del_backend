import { Router } from "express";
import { z } from "zod";
import { asyncHandler } from "../../common/async-handler";
import { authenticate, requireAuth } from "../../middleware/auth";
import { requirePermission } from "../../middleware/permissions";
import { validate } from "../../middleware/validate";
import { addressSchema, idParamSchema } from "@flp/shared-validation";
import { created, ok, paginated } from "../../common/api-response";
import { buildMeta } from "../../common/pagination";
import { addressService } from "./address.service";
import { customerService } from "./customer.service";

export const customerRouter = Router();
customerRouter.use(authenticate);

/* ------------------------------------------------------------------- self */
customerRouter.get("/me", asyncHandler(async (req, res) => ok(res, await customerService.me(requireAuth(req).userId))));
customerRouter.patch(
  "/me",
  validate({
    body: z.object({
      fullName: z.string().trim().min(2).max(80).optional(),
      email: z.string().email().nullable().optional(),
      avatarUrl: z.string().url().nullable().optional(),
    }),
  }),
  asyncHandler(async (req, res) => ok(res, await customerService.updateMe(requireAuth(req).userId, req.body))),
);

customerRouter.get("/me/addresses", asyncHandler(async (req, res) => ok(res, await addressService.list(requireAuth(req).userId))));
customerRouter.post(
  "/me/addresses",
  validate({ body: addressSchema }),
  asyncHandler(async (req, res) => created(res, await addressService.create(requireAuth(req).userId, req.body))),
);
customerRouter.patch(
  "/me/addresses/:id",
  validate({ params: idParamSchema, body: addressSchema.partial() }),
  asyncHandler(async (req, res) => ok(res, await addressService.update(requireAuth(req).userId, req.params.id!, req.body))),
);
customerRouter.delete(
  "/me/addresses/:id",
  validate({ params: idParamSchema }),
  asyncHandler(async (req, res) => ok(res, await addressService.remove(requireAuth(req).userId, req.params.id!))),
);

/* ------------------------------------------------------------------ admin */
customerRouter.get(
  "/",
  requirePermission("customers:read"),
  asyncHandler(async (req, res) => {
    const page = Number(req.query.page ?? 1);
    const pageSize = Math.min(Number(req.query.pageSize ?? 20), 100);
    const { items, total } = await customerService.list({
      page,
      pageSize,
      search: typeof req.query.search === "string" ? req.query.search : undefined,
      accountType: typeof req.query.accountType === "string" ? req.query.accountType : undefined,
      status: typeof req.query.status === "string" ? req.query.status : undefined,
    });
    return paginated(res, items, buildMeta(page, pageSize, total));
  }),
);
customerRouter.get("/:id", requirePermission("customers:read"), validate({ params: idParamSchema }), asyncHandler(async (req, res) => ok(res, await customerService.get(req.params.id!))));
customerRouter.patch(
  "/:id/status",
  requirePermission("customers:write"),
  validate({ params: idParamSchema, body: z.object({ status: z.enum(["ACTIVE", "SUSPENDED"]), note: z.string().max(300).optional() }) }),
  asyncHandler(async (req, res) => ok(res, await customerService.setStatus(req.params.id!, req.body.status, requireAuth(req).userId, req.body.note))),
);
