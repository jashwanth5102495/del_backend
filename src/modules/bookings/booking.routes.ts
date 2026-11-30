import { Router } from "express";
import { asyncHandler } from "../../common/async-handler";
import { authenticate } from "../../middleware/auth";
import { requirePermission } from "../../middleware/permissions";
import { validate } from "../../middleware/validate";
import { idParamSchema } from "@flp/shared-validation";
import { assignSchema, bookingController } from "./booking.controller";
import { cancelBookingBody, createBookingBody, estimateBookingSchema, updateBookingStatusBody } from "./booking.validation";

export const bookingRouter = Router();
bookingRouter.use(authenticate);

bookingRouter.post("/estimate", validate({ body: estimateBookingSchema }), asyncHandler(bookingController.estimate));
bookingRouter.post("/", validate({ body: createBookingBody }), asyncHandler(bookingController.create));
bookingRouter.get("/", asyncHandler(bookingController.list));
bookingRouter.get("/:id", validate({ params: idParamSchema }), asyncHandler(bookingController.get));
bookingRouter.get("/:id/otp", validate({ params: idParamSchema }), asyncHandler(bookingController.otps));
bookingRouter.patch(
  "/:id/status",
  validate({ params: idParamSchema, body: updateBookingStatusBody }),
  asyncHandler(bookingController.updateStatus),
);
bookingRouter.post(
  "/:id/cancel",
  validate({ params: idParamSchema, body: cancelBookingBody }),
  asyncHandler(bookingController.cancel),
);
bookingRouter.post(
  "/:id/assign",
  requirePermission("bookings:assign"),
  validate({ params: idParamSchema, body: assignSchema }),
  asyncHandler(bookingController.assign),
);
