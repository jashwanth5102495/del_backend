import { Router } from "express";
import { z } from "zod";
import { asyncHandler } from "../../common/async-handler";
import { authenticate, optionalAuthenticate } from "../../middleware/auth";
import { requirePermission } from "../../middleware/permissions";
import { validate } from "../../middleware/validate";
import { idParamSchema, productSchema } from "@flp/shared-validation";
import { productController } from "./product.controller";

export const productRouter = Router();

productRouter.get("/", optionalAuthenticate, asyncHandler(productController.list));
productRouter.get("/:id", optionalAuthenticate, validate({ params: idParamSchema }), asyncHandler(productController.get));
productRouter.post(
  "/",
  authenticate,
  requirePermission("products:write"),
  validate({ body: productSchema }),
  asyncHandler(productController.create),
);
productRouter.patch(
  "/:id",
  authenticate,
  requirePermission("products:write"),
  validate({ params: idParamSchema, body: productSchema.partial() }),
  asyncHandler(productController.update),
);
productRouter.delete(
  "/:id",
  authenticate,
  requirePermission("products:write"),
  validate({ params: idParamSchema }),
  asyncHandler(productController.archive),
);
productRouter.patch(
  "/:id/prices/:priceId",
  authenticate,
  requirePermission("products:write"),
  validate({
    params: z.object({ id: z.string().uuid(), priceId: z.string().uuid() }),
    body: z.object({
      unitPricePaise: z.number().int().min(1).optional(),
      minQty: z.number().int().min(1).optional(),
      maxQty: z.number().int().min(1).nullable().optional(),
      isActive: z.boolean().optional(),
    }),
  }),
  asyncHandler(productController.updatePrice),
);
