import { Router } from "express";
import { asyncHandler } from "../../common/async-handler";
import { authenticate } from "../../middleware/auth";
import { validate } from "../../middleware/validate";
import { writeLimiter } from "../../middleware/rate-limit";
import { addCartItemSchema, applyCouponSchema, idParamSchema, updateCartItemSchema } from "@flp/shared-validation";
import { cartController } from "./cart.controller";

export const cartRouter = Router();
cartRouter.use(authenticate);

cartRouter.get("/", asyncHandler(cartController.get));
cartRouter.delete("/", asyncHandler(cartController.clear));
cartRouter.post("/items", writeLimiter, validate({ body: addCartItemSchema }), asyncHandler(cartController.addItem));
cartRouter.patch(
  "/items/:id",
  validate({ params: idParamSchema, body: updateCartItemSchema }),
  asyncHandler(cartController.updateItem),
);
cartRouter.delete("/items/:id", validate({ params: idParamSchema }), asyncHandler(cartController.removeItem));
cartRouter.post("/coupon", validate({ body: applyCouponSchema }), asyncHandler(cartController.applyCoupon));
cartRouter.delete("/coupon", asyncHandler(cartController.removeCoupon));
