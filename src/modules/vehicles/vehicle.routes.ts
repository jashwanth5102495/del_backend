import { Router } from "express";
import { z } from "zod";
import { asyncHandler } from "../../common/async-handler";
import { authenticate, optionalAuthenticate, requireAuth } from "../../middleware/auth";
import { requirePermission } from "../../middleware/permissions";
import { validate } from "../../middleware/validate";
import { ok, paginated } from "../../common/api-response";
import { buildMeta } from "../../common/pagination";
import { idParamSchema, vehiclePricingSchema } from "@flp/shared-validation";
import { vehicleService } from "./vehicle.service";
import { pricingService } from "../pricing/pricing.service";
import { verificationDecisionSchema } from "@flp/shared-validation";

const categoryBody = z.object({
  code: z.string().trim().min(2).max(40),
  name: z.string().trim().min(2).max(80),
  description: z.string().max(500).optional().nullable(),
  capacityKg: z.number().int().positive(),
  maxVolumeCbm: z.number().positive().optional().nullable(),
  baseFarePaise: z.number().int().min(0),
  perKmPaise: z.number().int().min(0),
  perKgPaise: z.number().int().min(0),
  minimumFarePaise: z.number().int().min(0),
  loadingChargePaise: z.number().int().min(0).default(0),
  waitingChargePerHourPaise: z.number().int().min(0).default(0),
  isRefrigerated: z.boolean().default(false),
  isActive: z.boolean().default(true),
  sortOrder: z.number().int().default(0),
});

export const vehicleRouter = Router();

vehicleRouter.get("/categories", optionalAuthenticate, asyncHandler(async (req, res) => {
  const includeInactive = req.query.includeInactive === "true" && !!req.auth?.permissions.includes("vehicles:write");
  return ok(res, await vehicleService.listCategories(includeInactive));
}));

vehicleRouter.post(
  "/categories",
  authenticate,
  requirePermission("vehicles:write"),
  validate({ body: categoryBody }),
  asyncHandler(async (req, res) => ok(res, await vehicleService.createCategory(req.body, requireAuth(req).userId))),
);

vehicleRouter.patch(
  "/categories/:id",
  authenticate,
  requirePermission("vehicles:write"),
  validate({ params: idParamSchema, body: categoryBody.partial() }),
  asyncHandler(async (req, res) => ok(res, await vehicleService.updateCategory(req.params.id!, req.body, requireAuth(req).userId))),
);

vehicleRouter.patch(
  "/categories/:id/pricing",
  authenticate,
  requirePermission("pricing:write"),
  validate({ params: idParamSchema, body: vehiclePricingSchema.partial() }),
  asyncHandler(async (req, res) => ok(res, await pricingService.updateVehiclePricing(req.params.id!, req.body, requireAuth(req).userId))),
);

vehicleRouter.get(
  "/",
  authenticate,
  requirePermission("vehicles:read"),
  asyncHandler(async (req, res) => {
    const page = Number(req.query.page ?? 1);
    const pageSize = Math.min(Number(req.query.pageSize ?? 20), 100);
    const { items, total } = await vehicleService.list({
      page,
      pageSize,
      search: typeof req.query.search === "string" ? req.query.search : undefined,
      verificationStatus: typeof req.query.verificationStatus === "string" ? req.query.verificationStatus : undefined,
      partnerId: typeof req.query.partnerId === "string" ? req.query.partnerId : undefined,
    });
    return paginated(res, items, buildMeta(page, pageSize, total));
  }),
);

vehicleRouter.post(
  "/:id/verify",
  authenticate,
  requirePermission("vehicles:write"),
  validate({ params: idParamSchema, body: verificationDecisionSchema }),
  asyncHandler(async (req, res) =>
    ok(res, await vehicleService.verify(req.params.id!, req.body.action, req.body.note, requireAuth(req).userId)),
  ),
);

vehicleRouter.post(
  "/:id/status",
  authenticate,
  requirePermission("vehicles:write"),
  validate({ params: idParamSchema, body: z.object({ isActive: z.boolean() }) }),
  asyncHandler(async (req, res) => ok(res, await vehicleService.setActive(req.params.id!, req.body.isActive, requireAuth(req).userId))),
);
