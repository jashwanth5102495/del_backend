import { Router } from "express";
import { z } from "zod";
import { asyncHandler } from "../../common/async-handler";
import { authenticate } from "../../middleware/auth";
import { requirePermission } from "../../middleware/permissions";
import { validate } from "../../middleware/validate";
import { idParamSchema } from "@flp/shared-validation";
import { created, ok } from "../../common/api-response";
import { warehouseService } from "./warehouse.service";
import { requireAuth } from "../../middleware/auth";

const warehouseBody = z.object({
  code: z.string().trim().min(2).max(20),
  name: z.string().trim().min(2).max(140),
  addressLine: z.string().trim().min(5).max(240),
  city: z.string().trim().min(2).max(80),
  state: z.string().trim().min(2).max(80),
  pincode: z.string().regex(/^\d{6}$/),
  latitude: z.number().min(-90).max(90).optional().nullable(),
  longitude: z.number().min(-180).max(180).optional().nullable(),
  contactName: z.string().max(120).optional().nullable(),
  contactPhone: z.string().max(20).optional().nullable(),
  serviceAreaId: z.string().uuid().optional().nullable(),
  isActive: z.boolean().optional(),
});

export const warehouseRouter = Router();
warehouseRouter.use(authenticate, requirePermission("warehouses:read"));

warehouseRouter.get("/", asyncHandler(async (req, res) => ok(res, await warehouseService.list(req.query.activeOnly === "true"))));
warehouseRouter.get("/:id", validate({ params: idParamSchema }), asyncHandler(async (req, res) => ok(res, await warehouseService.get(req.params.id!))));
warehouseRouter.post(
  "/",
  requirePermission("warehouses:write"),
  validate({ body: warehouseBody }),
  asyncHandler(async (req, res) => created(res, await warehouseService.create(req.body, requireAuth(req).userId))),
);
warehouseRouter.patch(
  "/:id",
  requirePermission("warehouses:write"),
  validate({ params: idParamSchema, body: warehouseBody.partial() }),
  asyncHandler(async (req, res) => ok(res, await warehouseService.update(req.params.id!, req.body, requireAuth(req).userId))),
);
warehouseRouter.put(
  "/:id/staff",
  requirePermission("warehouses:write"),
  validate({ params: idParamSchema, body: z.object({ userIds: z.array(z.string().uuid()) }) }),
  asyncHandler(async (req, res) => ok(res, await warehouseService.assignStaff(req.params.id!, req.body.userIds, requireAuth(req).userId))),
);
