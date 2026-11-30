import { Router } from "express";
import { z } from "zod";
import { asyncHandler } from "../../common/async-handler";
import { authenticate, optionalAuthenticate, requireAuth } from "../../middleware/auth";
import { requirePermission } from "../../middleware/permissions";
import { validate } from "../../middleware/validate";
import { idParamSchema, reviewSchema } from "@flp/shared-validation";
import { created, ok, paginated } from "../../common/api-response";
import { buildMeta } from "../../common/pagination";
import { prisma } from "../../config/prisma";
import { AppError } from "../../common/errors";
import { notifyUser } from "../notifications/notification.service";

export const reviewRouter = Router();

reviewRouter.get(
  "/product/:id",
  optionalAuthenticate,
  validate({ params: idParamSchema }),
  asyncHandler(async (req, res) => {
    const page = Number(req.query.page ?? 1);
    const pageSize = Math.min(Number(req.query.pageSize ?? 10), 50);
    const where = { productId: req.params.id!, isPublished: true };
    const [items, total, aggregate] = await Promise.all([
      prisma.review.findMany({
        where,
        include: { user: { select: { fullName: true, avatarUrl: true } } },
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.review.count({ where }),
      prisma.review.aggregate({ where, _avg: { rating: true }, _count: true }),
    ]);
    return ok(res, {
      items: items.map((r) => ({ id: r.id, rating: r.rating, comment: r.comment, createdAt: r.createdAt.toISOString(), author: r.user.fullName, avatarUrl: r.user.avatarUrl })),
      meta: buildMeta(page, pageSize, total),
      averageRating: Math.round((aggregate._avg.rating ?? 0) * 10) / 10,
    });
  }),
);

reviewRouter.use(authenticate);

reviewRouter.post(
  "/",
  validate({ body: reviewSchema }),
  asyncHandler(async (req, res) => {
    const auth = requireAuth(req);
    if (!req.body.orderId && !req.body.bookingId) throw AppError.validation("A review must reference an order or booking");

    if (req.body.orderId) {
      const order = await prisma.order.findUnique({ where: { id: req.body.orderId } });
      if (!order) throw AppError.notFound("Order");
      if (order.customerId !== auth.userId) throw AppError.forbidden();
      if (order.status !== "DELIVERED") throw AppError.unprocessable("You can review once the order is delivered");
      const existing = await prisma.review.findFirst({ where: { orderId: order.id, userId: auth.userId } });
      if (existing) throw AppError.conflict("You have already reviewed this order");
    }
    if (req.body.bookingId) {
      const booking = await prisma.transportBooking.findUnique({
        where: { id: req.body.bookingId },
        include: { assignments: { where: { status: "ACCEPTED" }, take: 1 } },
      });
      if (!booking) throw AppError.notFound("Booking");
      if (booking.customerId !== auth.userId) throw AppError.forbidden();
      if (!["DELIVERED", "COMPLETED"].includes(booking.status)) throw AppError.unprocessable("You can review once the trip is complete");
      if (booking.assignments[0]) {
        const partnerId = booking.assignments[0].partnerId;
        const partnerAggregate = await prisma.review.aggregate({ where: { partnerId }, _avg: { rating: true }, _count: true });
        const count = partnerAggregate._count + 1;
        const nextRating = ((partnerAggregate._avg.rating ?? 5) * (count - 1) + req.body.rating) / count;
        await prisma.partnerProfile.update({ where: { id: partnerId }, data: { rating: Math.round(nextRating * 100) / 100 } });
      }
    }

    const review = await prisma.review.create({
      data: {
        userId: auth.userId,
        orderId: req.body.orderId ?? null,
        bookingId: req.body.bookingId ?? null,
        productId: req.body.productId ?? null,
        partnerId: req.body.partnerId ?? null,
        rating: req.body.rating,
        comment: req.body.comment ?? null,
      },
    });
    await notifyUser({ userId: auth.userId, title: "Thanks for your review", body: "Your feedback helps us improve the service.", type: "REVIEW" });
    return created(res, review);
  }),
);

reviewRouter.get("/", requirePermission("reviews:read"), asyncHandler(async (req, res) => {
  const page = Number(req.query.page ?? 1);
  const pageSize = Math.min(Number(req.query.pageSize ?? 20), 100);
  const where = { ...(req.query.rating ? { rating: Number(req.query.rating) } : {}) };
  const [items, total] = await Promise.all([
    prisma.review.findMany({
      where,
      include: { user: { select: { fullName: true } }, product: { select: { name: true } } },
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.review.count({ where }),
  ]);
  return paginated(res, items, buildMeta(page, pageSize, total));
}));

reviewRouter.patch(
  "/:id",
  requirePermission("reviews:read"),
  validate({ params: idParamSchema, body: z.object({ isPublished: z.boolean() }) }),
  asyncHandler(async (req, res) => ok(res, await prisma.review.update({ where: { id: req.params.id! }, data: { isPublished: req.body.isPublished } }))),
);
