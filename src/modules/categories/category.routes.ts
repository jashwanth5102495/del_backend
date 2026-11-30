import { Router } from "express";
import { asyncHandler } from "../../common/async-handler";
import { authenticate, optionalAuthenticate } from "../../middleware/auth";
import { requirePermission } from "../../middleware/permissions";
import { validate } from "../../middleware/validate";
import { categorySchema, idParamSchema } from "@flp/shared-validation";
import { categoryController } from "./category.controller";

export const categoryRouter = Router();

categoryRouter.get("/", optionalAuthenticate, asyncHandler(categoryController.list));
categoryRouter.get("/:id", validate({ params: idParamSchema }), asyncHandler(categoryController.get));
categoryRouter.post("/", authenticate, requirePermission("categories:write"), validate({ body: categorySchema }), asyncHandler(categoryController.create));
categoryRouter.patch(
  "/:id",
  authenticate,
  requirePermission("categories:write"),
  validate({ params: idParamSchema, body: categorySchema.partial() }),
  asyncHandler(categoryController.update),
);
categoryRouter.delete("/:id", authenticate, requirePermission("categories:write"), validate({ params: idParamSchema }), asyncHandler(categoryController.remove));
