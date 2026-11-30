import { Router } from "express";
import { asyncHandler } from "../../common/async-handler";
import { authenticate } from "../../middleware/auth";
import { validate } from "../../middleware/validate";
import { idParamSchema } from "@flp/shared-validation";
import { ok } from "../../common/api-response";
import { getBookingTimeline, getOrderTimeline } from "./timeline.service";
import { prisma } from "../../config/prisma";
import { AppError } from "../../common/errors";

export const timelineRouter = Router();
timelineRouter.use(authenticate);

timelineRouter.get(
  "/booking/:id",
  validate({ params: idParamSchema }),
  asyncHandler(async (req, res) => {
    const booking = await prisma.transportBooking.findUnique({
      where: { id: req.params.id! },
      select: { customerId: true, assignments: { select: { partnerId: true } } },
    });
    if (!booking) throw AppError.notFound("Booking");
    const auth = req.auth!;
    const isStaff = auth.permissions.includes("tracking:read");
    const allowed = isStaff || booking.customerId === auth.userId || booking.assignments.some((a) => a.partnerId === auth.partnerId);
    if (!allowed) throw AppError.forbidden();
    return ok(res, await getBookingTimeline(req.params.id!));
  }),
);

timelineRouter.get(
  "/order/:id",
  validate({ params: idParamSchema }),
  asyncHandler(async (req, res) => {
    const order = await prisma.order.findUnique({ where: { id: req.params.id! }, select: { customerId: true } });
    if (!order) throw AppError.notFound("Order");
    const auth = req.auth!;
    if (!auth.permissions.includes("orders:read") && order.customerId !== auth.userId) throw AppError.forbidden();
    return ok(res, await getOrderTimeline(req.params.id!));
  }),
);

export { getBookingTimeline, getOrderTimeline };
