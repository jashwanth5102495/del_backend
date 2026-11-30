import { prisma } from "../../config/prisma";
import { AppError } from "../../common/errors";
import { percentOf } from "../../common/money";
import type { OrderType } from "@flp/shared-types";

export interface CouponResult {
  couponId: string;
  code: string;
  discountPaise: number;
  description: string | null;
}

const APPLIES_TO: Record<string, OrderType[]> = {
  ALL: ["B2C", "B2B", "WHOLESALE", "FACTORY"],
  B2C: ["B2C"],
  B2B: ["B2B", "WHOLESALE", "FACTORY"],
};

/**
 * Validates a coupon against the buyer, cart value and usage limits, and
 * returns the exact discount. Throws a readable reason when it cannot apply.
 */
export async function evaluateCoupon(input: {
  code: string;
  userId: string;
  subtotalPaise: number;
  orderType: OrderType;
}): Promise<CouponResult> {
  const code = input.code.trim().toUpperCase();
  const coupon = await prisma.coupon.findUnique({
    where: { code },
    include: { redemptions: { where: { userId: input.userId } } },
  });

  if (!coupon || !coupon.isActive) throw AppError.badRequest("This coupon code is not valid");
  const now = new Date();
  if (coupon.startsAt > now) throw AppError.badRequest("This coupon is not active yet");
  if (coupon.endsAt < now) throw AppError.badRequest("This coupon has expired");
  if (coupon.usageLimit !== null && coupon.usedCount >= coupon.usageLimit) {
    throw AppError.badRequest("This coupon has reached its usage limit");
  }
  if (coupon.redemptions.length >= coupon.perUserLimit) {
    throw AppError.badRequest("You have already used this coupon");
  }
  if (input.subtotalPaise < coupon.minOrderPaise) {
    throw AppError.badRequest(`This coupon applies on orders above ₹${(coupon.minOrderPaise / 100).toFixed(0)}`);
  }
  const allowedTypes = APPLIES_TO[coupon.appliesTo] ?? [];
  if (!allowedTypes.includes(input.orderType)) {
    throw AppError.badRequest("This coupon is not applicable to this order type");
  }

  const rawDiscount =
    coupon.discountType === "PERCENT"
      ? percentOf(input.subtotalPaise, coupon.discountValue)
      : coupon.discountValue;
  const capped = coupon.maxDiscountPaise ? Math.min(rawDiscount, coupon.maxDiscountPaise) : rawDiscount;

  return {
    couponId: coupon.id,
    code: coupon.code,
    discountPaise: Math.min(capped, input.subtotalPaise),
    description: coupon.description,
  };
}

export async function redeemCoupon(input: { couponId: string; userId: string; orderId: string }): Promise<void> {
  await prisma.$transaction([
    prisma.couponRedemption.create({
      data: { couponId: input.couponId, userId: input.userId, orderId: input.orderId },
    }),
    prisma.coupon.update({ where: { id: input.couponId }, data: { usedCount: { increment: 1 } } }),
  ]);
}

export const couponService = {
  async list(query: { page: number; pageSize: number; search?: string; activeOnly?: boolean }) {
    const where = {
      ...(query.search ? { code: { contains: query.search.toUpperCase() } } : {}),
      ...(query.activeOnly ? { isActive: true } : {}),
    };
    const [items, total] = await Promise.all([
      prisma.coupon.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      prisma.coupon.count({ where }),
    ]);
    return { items, total };
  },
  evaluateCoupon,
  redeemCoupon,
};
