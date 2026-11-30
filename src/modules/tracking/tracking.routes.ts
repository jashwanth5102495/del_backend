import { Router } from "express";
import { asyncHandler } from "../../common/async-handler";
import { authenticate } from "../../middleware/auth";
import { requirePermission } from "../../middleware/permissions";
import { validate } from "../../middleware/validate";
import { idParamSchema, locationUpdateSchema } from "@flp/shared-validation";
import { locationLimiter } from "../../middleware/rate-limit";
import { trackingController } from "./tracking.controller";

export const trackingRouter = Router();
trackingRouter.use(authenticate);

trackingRouter.get("/booking/:id", validate({ params: idParamSchema }), asyncHandler(trackingController.booking));
trackingRouter.get("/booking/:id/history", validate({ params: idParamSchema }), asyncHandler(trackingController.history));
trackingRouter.get("/order/:id", validate({ params: idParamSchema }), asyncHandler(trackingController.order));
trackingRouter.get("/active", requirePermission("tracking:read"), asyncHandler(trackingController.active));
trackingRouter.get("/stale", requirePermission("tracking:read"), asyncHandler(trackingController.stale));
trackingRouter.post("/location", locationLimiter, validate({ body: locationUpdateSchema }), asyncHandler(trackingController.publishLocation));
