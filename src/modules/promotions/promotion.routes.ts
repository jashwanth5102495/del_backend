import { Router } from "express";
import { z } from "zod";
import { asyncHandler } from "../../common/async-handler";
import { authenticate, requireAuth } from "../../middleware/auth";
import { requirePermission } from "../../middleware/permissions";
import { validate } from "../../middleware/validate";
import { couponSchema, idParamSchema } from "@flp/shared-validation";
import { created, ok, paginated } from "../../common/api-response";
import { buildMeta } from "../../common/pagination";
import { prisma } from "../../config/prisma";
import { couponService, evaluateCoupon } from "./coupon.service";
import { recordAudit } from "../../middleware/audit";
import { orderTypeFor } from "../cart/cart.service";

export const promotionRouter = Router();

/** Public: shows active coupons appliesTo filter for the marketing strip. */
promotionRouter.get("/public", asyncHandler(async (_req, res) => {
  const coupons = await prisma.coupon.findMany({
    where: { isActive: true, startsAt: { lte: new Date() }, endsAt: { gte: new Date() } },
    select: { code: true, description: true, discountType: true, discountValue: true, minOrderPaise: true, endsAt: true },
    orderBy: { createdAt: "desc" },
    take: 20,
  });
  return ok(res, coupons);
}));

promotionRouter.use(authenticate);

promotionRouter.get("/", requirePermission("promotions:read"), asyncHandler(async (req, res) => {
  const page = Number(req.query.page ?? 1);
  const pageSize = Math.min(Number(req.query.pageSize ?? 20), 100);
  const { items, total } = await couponService.list({
    page,
    pageSize,
    search: typeof req.query.search === "string" ? req.query.search : undefined,
    activeOnly: req.query.activeOnly === "true",
  });
  return paginated(res, items, buildMeta(page, pageSize, total));
}));

promotionRouter.post(
  "/",
  requirePermission("promotions:write"),
  validate({ body: couponSchema }),
  asyncHandler(async (req, res) => {
    const created_ = await prisma.coupon.create({ data: req.body as never });
    await recordAudit({ action: "coupon.created", entityType: "Coupon", entityId: created_.id, after: req.body, userId: requireAuth(req).userId });
    return created(res, created_);
  }),
);

promotionRouter.patch(
  "/:id",
  requirePermission("promotions:write"),
  validate({ params: idParamSchema, body: couponSchema.partial() }),
  asyncHandler(async (req, res) => {
    const updated = await prisma.coupon.update({ where: { id: req.params.id! }, data: req.body as never });
    await recordAudit({ action: "coupon.updated", entityType: "Coupon", entityId: req.params.id!, after: req.body, userId: requireAuth(req).userId });
    return ok(res, updated);
  }),
);

promotionRouter.post(
  "/validate",
  validate({
    body: z.object({ code: z.string().trim().min(2), subtotalPaise: z.number().int().min(0) }),
  }),
  asyncHandler(async (req, res) => {
    const auth = requireAuth(req);
    const coupon = await evaluateCoupon({
      code: req.body.code,
      userId: auth.userId,
      subtotalPaise: req.body.subtotalPaise,
      orderType: orderTypeFor(auth.accountType),
    });
    return ok(res, coupon);
  }),
);
