import type { Request, Response } from "express";
import { ok } from "../../common/api-response";
import { requireAuth } from "../../middleware/auth";
import { prisma } from "../../config/prisma";
import { AppError } from "../../common/errors";
import { trackingService } from "./tracking.service";

function isStaff(req: Request): boolean {
  return !!req.auth?.permissions.includes("tracking:read");
}

async function assertCanViewBooking(req: Request, bookingId: string): Promise<void> {
  const auth = requireAuth(req);
  if (isStaff(req)) return;
  const booking = await prisma.transportBooking.findUnique({
    where: { id: bookingId },
    select: { customerId: true, assignments: { select: { partnerId: true, status: true } } },
  });
  if (!booking) throw AppError.notFound("Booking");
  const owns = booking.customerId === auth.userId;
  const assigned = !!auth.partnerId && booking.assignments.some((a) => a.partnerId === auth.partnerId && a.status === "ACCEPTED");
  if (!owns && !assigned) throw AppError.forbidden();
}

export const trackingController = {
  async booking(req: Request, res: Response) {
    await assertCanViewBooking(req, req.params.id!);
    return ok(res, await trackingService.getBookingSnapshot(req.params.id!));
  },
  async order(req: Request, res: Response) {
    const auth = requireAuth(req);
    if (!isStaff(req)) {
      const order = await prisma.order.findUnique({ where: { id: req.params.id! }, select: { customerId: true } });
      if (!order) throw AppError.notFound("Order");
      if (order.customerId !== auth.userId) throw AppError.forbidden();
    }
    return ok(res, await trackingService.getOrderSnapshot(req.params.id!));
  },
  async active(req: Request, res: Response) {
    requireAuth(req);
    return ok(res, await trackingService.activeSnapshots());
  },
  async history(req: Request, res: Response) {
    const auth = requireAuth(req);
    if (!isStaff(req)) {
      const booking = await prisma.transportBooking.findUnique({ where: { id: req.params.id! }, select: { customerId: true } });
      if (!booking) throw AppError.notFound("Booking");
      if (booking.customerId !== auth.userId) throw AppError.forbidden();
    }
    return ok(res, await trackingService.locationHistory(req.params.id!, Number(req.query.limit ?? 200)));
  },
  async publishLocation(req: Request, res: Response) {
    const auth = requireAuth(req);
    if (!auth.partnerId) throw AppError.forbidden("Only partners can publish GPS locations");
    const result = await trackingService.recordLocation({
      partnerId: auth.partnerId,
      userId: auth.userId,
      bookingId: req.body.bookingId,
      shipmentId: req.body.shipmentId,
      latitude: req.body.latitude,
      longitude: req.body.longitude,
      heading: req.body.heading,
      speedKph: req.body.speedKph,
      accuracyMeters: req.body.accuracyMeters,
      recordedAt: req.body.recordedAt,
      clientEventId: req.body.clientEventId,
    });
    return ok(res, result);
  },
  async stale(req: Request, res: Response) {
    requireAuth(req);
    return ok(res, await trackingService.stalePartners());
  },
};
