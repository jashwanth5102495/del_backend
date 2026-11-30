import { Router } from "express";
import { z } from "zod";
import { asyncHandler } from "../../common/async-handler";
import { authenticate } from "../../middleware/auth";
import { requirePermission } from "../../middleware/permissions";
import { validate } from "../../middleware/validate";
import { stockReceiptSchema, stockTransferSchema } from "@flp/shared-validation";
import { paginated, ok, created } from "../../common/api-response";
import { buildMeta } from "../../common/pagination";
import { inventoryService } from "./inventory.service";
import { requireAuth } from "../../middleware/auth";

export const inventoryRouter = Router();
inventoryRouter.use(authenticate, requirePermission("inventory:read"));

inventoryRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    const page = Number(req.query.page ?? 1);
    const pageSize = Math.min(Number(req.query.pageSize ?? 20), 100);
    const { items, total } = await inventoryService.list({
      warehouseId: typeof req.query.warehouseId === "string" ? req.query.warehouseId : undefined,
      search: typeof req.query.search === "string" ? req.query.search : undefined,
      lowStock: req.query.lowStock === "true",
      page,
      pageSize,
    });
    return paginated(res, items, buildMeta(page, pageSize, total));
  }),
);
inventoryRouter.get("/summary", asyncHandler(async (_req, res) => ok(res, await inventoryService.summary())));
inventoryRouter.get("/low-stock", asyncHandler(async (_req, res) => ok(res, await inventoryService.lowStock())));
inventoryRouter.get(
  "/movements",
  asyncHandler(async (req, res) => {
    const page = Number(req.query.page ?? 1);
    const pageSize = Math.min(Number(req.query.pageSize ?? 20), 100);
    const { items, total } = await inventoryService.movements({
      productId: typeof req.query.productId === "string" ? req.query.productId : undefined,
      warehouseId: typeof req.query.warehouseId === "string" ? req.query.warehouseId : undefined,
      page,
      pageSize,
    });
    return paginated(res, items, buildMeta(page, pageSize, total));
  }),
);
inventoryRouter.post(
  "/receipts",
  requirePermission("inventory:write"),
  validate({ body: stockReceiptSchema }),
  asyncHandler(async (req, res) => created(res, await inventoryService.receive(req.body, requireAuth(req).userId))),
);
inventoryRouter.post(
  "/transfers",
  requirePermission("inventory:write"),
  validate({ body: stockTransferSchema }),
  asyncHandler(async (req, res) => created(res, await inventoryService.transfer(req.body, requireAuth(req).userId))),
);
inventoryRouter.patch(
  "/:id/adjust",
  requirePermission("inventory:write"),
  validate({ params: z.object({ id: z.string().uuid() }), body: z.object({ onHandQty: z.number().int().min(0), reason: z.string().min(3).max(300) }) }),
  asyncHandler(async (req, res) => ok(res, await inventoryService.adjust(req.params.id!, req.body.onHandQty, req.body.reason, requireAuth(req).userId))),
);
