import { Router } from "express";
import { asyncHandler } from "../../common/async-handler";
import { authenticate } from "../../middleware/auth";
import { requirePermission } from "../../middleware/permissions";
import { validate } from "../../middleware/validate";
import { idParamSchema } from "@flp/shared-validation";
import { autoAssignParams, dispatchController, dispatchManualAssignBody } from "./dispatch.controller";
import { dispatchService } from "./dispatch.service";
import { ok } from "../../common/api-response";

export const dispatchRouter = Router();
dispatchRouter.use(authenticate, requirePermission("bookings:assign"));

dispatchRouter.get("/queue", asyncHandler(dispatchController.queue));
dispatchRouter.get("/partners", asyncHandler(dispatchController.availablePartners));
dispatchRouter.post(
  "/auto-assign/:bookingId",
  validate({ params: autoAssignParams }),
  asyncHandler(dispatchController.autoAssign),
);
dispatchRouter.post("/expire-offers", asyncHandler(dispatchController.expire));
dispatchRouter.post(
  "/assign/:id",
  validate({ params: idParamSchema, body: dispatchManualAssignBody }),
  asyncHandler(async (req, res) => {
    const auth = req.auth!;
    return ok(res, await dispatchService.manualAssign(req.params.id!, req.body.partnerId, req.body.vehicleId, auth.userId, req.body.note));
  }),
);
