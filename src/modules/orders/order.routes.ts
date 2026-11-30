import { Router } from "express";
import { asyncHandler } from "../../common/async-handler";
import { authenticate } from "../../middleware/auth";
import { requirePermission } from "../../middleware/permissions";
import { validate } from "../../middleware/validate";
import { checkoutSchema, idParamSchema, updateOrderStatusSchema } from "@flp/shared-validation";
import { orderController } from "./order.controller";
import { z } from "zod";

export const orderRouter = Router();
orderRouter.use(authenticate);

orderRouter.post("/checkout", validate({ body: checkoutSchema }), asyncHandler(orderController.checkout));
orderRouter.get("/", asyncHandler(orderController.list));
orderRouter.get("/:id", validate({ params: idParamSchema }), asyncHandler(orderController.get));
orderRouter.patch(
  "/:id/status",
  requirePermission("orders:write"),
  validate({ params: idParamSchema, body: updateOrderStatusSchema }),
  asyncHandler(orderController.updateStatus),
);
orderRouter.post(
  "/:id/cancel",
  validate({ params: idParamSchema, body: z.object({ reason: z.string().trim().min(3).max(300) }) }),
  asyncHandler(orderController.cancel),
);
