import type { Request, Response } from "express";
import { created, ok, paginated } from "../../common/api-response";
import { buildMeta } from "../../common/pagination";
import { requireAuth } from "../../middleware/auth";
import { bookingService } from "./booking.service";
import type { BookingStatus } from "@flp/shared-types";
import { z } from "zod";
import { estimateBookingSchema } from "./booking.validation";

function staff(req: Request): boolean {
  const auth = requireAuth(req);
  return auth.permissions.includes("bookings:read");
}

export const bookingController = {
  async estimate(req: Request, res: Response) {
    requireAuth(req);
    return ok(res, await bookingService.estimate(estimateBookingSchema.parse(req.body)));
  },
  async create(req: Request, res: Response) {
    const auth = requireAuth(req);
    return created(res, await bookingService.create(auth.userId, auth.accountType, req.body));
  },
  async list(req: Request, res: Response) {
    const auth = requireAuth(req);
    const page = Number(req.query.page ?? 1);
    const pageSize = Math.min(Number(req.query.pageSize ?? 20), 100);
    const { items, total } = await bookingService.list({
      userId: auth.userId,
      isStaff: staff(req),
      partnerId: auth.partnerId,
      isPartner: !!auth.partnerId && !staff(req),
      filters: {
        status: typeof req.query.status === "string" ? req.query.status : undefined,
        bookingType: typeof req.query.bookingType === "string" ? req.query.bookingType : undefined,
        search: typeof req.query.search === "string" ? req.query.search : undefined,
        page,
        pageSize,
        from: typeof req.query.from === "string" ? new Date(req.query.from) : undefined,
        to: typeof req.query.to === "string" ? new Date(req.query.to) : undefined,
      },
    });
    return paginated(res, items, buildMeta(page, pageSize, total));
  },
  async get(req: Request, res: Response) {
    const auth = requireAuth(req);
    return ok(res, await bookingService.getById(req.params.id!, { userId: auth.userId, isStaff: staff(req), partnerId: auth.partnerId }));
  },
  async otps(req: Request, res: Response) {
    const auth = requireAuth(req);
    return ok(res, await bookingService.getDeliveryOtps(req.params.id!, auth.userId));
  },
  async updateStatus(req: Request, res: Response) {
    const auth = requireAuth(req);
    const isStaff = staff(req);
    return ok(
      res,
      await bookingService.updateStatus(
        req.params.id!,
        req.body.status as BookingStatus,
        { userId: auth.userId, isStaff, partnerId: auth.partnerId, actorName: auth.fullName },
        { otp: req.body.otp, note: req.body.note, proofOfDelivery: req.body.proofOfDelivery },
      ),
    );
  },
  async cancel(req: Request, res: Response) {
    const auth = requireAuth(req);
    return ok(res, await bookingService.cancel(req.params.id!, req.body.reason, { userId: auth.userId, isStaff: staff(req) }));
  },
  async assign(req: Request, res: Response) {
    const auth = requireAuth(req);
    const { dispatchService } = await import("../dispatch/dispatch.service");
    return ok(res, await dispatchService.manualAssign(req.params.id!, req.body.partnerId, req.body.vehicleId, auth.userId, req.body.note));
  },
};

export const assignSchema = z.object({
  partnerId: z.string().uuid(),
  vehicleId: z.string().uuid(),
  note: z.string().max(300).optional(),
});
