import type { OrderStatus, Prisma } from "@prisma/client";
import { prisma } from "../../config/prisma";
import { AppError } from "../../common/errors";
import { recordAudit } from "../../middleware/audit";
import { emitToOrder, emitToUser } from "../../sockets/emitter";

/**
 * The restaurant console speaks a simpler order status language than the
 * platform's `OrderStatus` enum. Both directions are mapped here so the owner
 * app never needs to know about PLACED / READY_FOR_DISPATCH / ...
 */
export type OwnerOrderStatus =
  | "NEW"
  | "ACCEPTED"
  | "PREPARING"
  | "READY"
  | "PICKED_UP"
  | "COMPLETED"
  | "CANCELLED";

export function toOwnerStatus(status: OrderStatus): OwnerOrderStatus {
  switch (status) {
    case "PENDING_PAYMENT":
    case "PLACED":
      return "NEW";
    case "CONFIRMED":
      return "ACCEPTED";
    case "PROCESSING":
      return "PREPARING";
    case "PACKED":
    case "READY_FOR_DISPATCH":
      return "READY";
    case "DISPATCHED":
    case "OUT_FOR_DELIVERY":
      return "PICKED_UP";
    case "DELIVERED":
      return "COMPLETED";
    default:
      return "CANCELLED";
  }
}

const ACTION_TARGET: Record<string, OrderStatus> = {
  ACCEPT: "CONFIRMED",
  START_PREPARING: "PROCESSING",
  MARK_READY: "READY_FOR_DISPATCH",
  PICKED_UP: "OUT_FOR_DELIVERY",
  COMPLETE: "DELIVERED",
  REJECT: "CANCELLED",
  CANCEL: "CANCELLED",
};

const orderInclude = {
  customer: { select: { fullName: true, phone: true } },
  items: true,
} satisfies Prisma.OrderInclude;

type OrderWithRelations = Prisma.OrderGetPayload<{ include: typeof orderInclude }>;

const money = (paise: number) => Math.round(paise) / 100;

function startOfToday(): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

function periodStart(period: string): Date {
  if (period === "week") return new Date(startOfToday().getTime() - 6 * 86_400_000);
  if (period === "month") return new Date(startOfToday().getTime() - 29 * 86_400_000);
  return startOfToday();
}

function toOrderDto(order: OrderWithRelations) {
  return {
    id: order.id,
    orderNumber: order.orderNumber,
    status: toOwnerStatus(order.status),
    customerName: order.customer.fullName,
    items: order.items.map((item) => ({ name: item.productName, qty: item.quantity })),
    total: money(order.totalPaise),
    paymentStatus: order.paymentStatus,
    instructions: order.customerNote ?? undefined,
    orderType: "DELIVERY" as const,
    createdAt: order.placedAt.toISOString(),
  };
}

function toItemDto(item: {
  id: string;
  name: string;
  description: string;
  pricePaise: number;
  discountedPricePaise: number | null;
  imageUrl: string | null;
  categoryId: string | null;
  isVeg: boolean;
  prepTimeMinutes: number;
  isAvailable: boolean;
  isSoldOut: boolean;
  tags: string[];
}) {
  return {
    id: item.id,
    name: item.name,
    description: item.description,
    price: money(item.pricePaise),
    discountedPrice: item.discountedPricePaise ? money(item.discountedPricePaise) : undefined,
    image: item.imageUrl ?? undefined,
    categoryId: item.categoryId ?? "",
    isVeg: item.isVeg,
    prepTime: item.prepTimeMinutes,
    isAvailable: item.isAvailable,
    isSoldOut: item.isSoldOut,
    tags: item.tags,
  };
}

export const restaurantService = {
  /**
   * Resolve (and on first use provision) the restaurant belonging to a signed-in
   * owner. The console signs in with a phone OTP only, so the first visit mints a
   * restaurant shell the owner can immediately fill in.
   */
  async ensureProfile(userId: string) {
    const existing = await prisma.restaurantProfile.findFirst({ where: { ownerUserId: userId } });
    if (existing) return existing;

    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new AppError(401, "UNAUTHORIZED", "Account not found");

    const business =
      (await prisma.business.findFirst({
        where: { ownerUserId: userId, businessType: "RESTAURANT" },
        orderBy: { createdAt: "asc" },
      })) ?? (await prisma.business.findFirst({ where: { ownerUserId: userId }, orderBy: { createdAt: "asc" } }));

    const target =
      business ??
      (await prisma.business.create({
        data: {
          ownerUserId: userId,
          legalName: user.fullName,
          tradeName: user.fullName,
          businessType: "RESTAURANT",
          contactEmail: user.email,
          contactPhone: user.phone ?? "",
          verificationStatus: "PENDING",
        },
      }));

    return prisma.restaurantProfile.create({
      data: {
        businessId: target.id,
        ownerUserId: userId,
        addressLine: null,
        cuisines: [],
      },
    });
  },

  async dashboard(userId: string) {
    const profile = await this.ensureProfile(userId);
    const business = await prisma.business.findUniqueOrThrow({ where: { id: profile.businessId } });

    const start = startOfToday();
    const orders = await prisma.order.findMany({
      where: { businessId: profile.businessId, placedAt: { gte: start } },
      include: orderInclude,
      orderBy: { placedAt: "desc" },
    });

    const counts = { NEW: 0, ACCEPTED: 0, PREPARING: 0, READY: 0, COMPLETED: 0 };
    let revenuePaise = 0;
    let pendingSettlementPaise = 0;
    const tally = new Map<string, { count: number; pricePaise: number }>();

    for (const order of orders) {
      const status = toOwnerStatus(order.status);
      if (status === "NEW") counts.NEW += 1;
      if (status === "ACCEPTED") counts.ACCEPTED += 1;
      if (status === "PREPARING") counts.PREPARING += 1;
      if (status === "READY") counts.READY += 1;
      if (status === "COMPLETED") {
        counts.COMPLETED += 1;
        revenuePaise += order.totalPaise;
        if (order.paymentStatus === "PENDING") pendingSettlementPaise += order.totalPaise;
      }
      if (status !== "CANCELLED") {
        for (const item of order.items) {
          const entry = tally.get(item.productName) ?? { count: 0, pricePaise: item.unitPricePaise };
          entry.count += item.quantity;
          tally.set(item.productName, entry);
        }
      }
    }

    const bestSellers = [...tally.entries()]
      .sort((a, b) => b[1].count - a[1].count)
      .slice(0, 5)
      .map(([name, entry]) => ({ name, count: entry.count, price: money(entry.pricePaise) }));

    const address = [profile.addressLine, profile.city].filter(Boolean).join(", ");

    return {
      restaurantName: business.tradeName ?? business.legalName,
      address,
      isOnline: profile.isOnline,
      newOrders: counts.NEW,
      preparingOrders: counts.ACCEPTED + counts.PREPARING,
      readyOrders: counts.READY,
      completedToday: counts.COMPLETED,
      revenueToday: money(revenuePaise),
      pendingSettlement: money(pendingSettlementPaise),
      bestSellers,
    };
  },

  async setStatus(userId: string, isOnline: boolean) {
    const profile = await this.ensureProfile(userId);
    const updated = await prisma.restaurantProfile.update({
      where: { id: profile.id },
      data: { isOnline },
    });
    return { isOnline: updated.isOnline };
  },

  async categories(userId: string) {
    const profile = await this.ensureProfile(userId);
    const categories = await prisma.restaurantCategory.findMany({
      where: { restaurantId: profile.id },
      include: { _count: { select: { items: true } } },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    });
    return categories.map((category) => ({
      id: category.id,
      name: category.name,
      itemCount: category._count.items,
    }));
  },

  async createCategory(userId: string, name: string) {
    const profile = await this.ensureProfile(userId);
    const exists = await prisma.restaurantCategory.findFirst({
      where: { restaurantId: profile.id, name: { equals: name, mode: "insensitive" } },
    });
    if (exists) throw new AppError(409, "CONFLICT", "That category already exists");
    const created = await prisma.restaurantCategory.create({
      data: { restaurantId: profile.id, name },
    });
    return { id: created.id, name: created.name, itemCount: 0 };
  },

  async items(userId: string) {
    const profile = await this.ensureProfile(userId);
    const items = await prisma.restaurantItem.findMany({
      where: { restaurantId: profile.id },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    });
    return items.map(toItemDto);
  },

  async createItem(
    userId: string,
    input: {
      name: string;
      description?: string;
      price: number;
      discountedPrice?: number;
      categoryId?: string;
      isVeg?: boolean;
      prepTime?: number;
      image?: string;
      tags?: string[];
    },
  ) {
    const profile = await this.ensureProfile(userId);
    if (input.categoryId) {
      const category = await prisma.restaurantCategory.findFirst({
        where: { id: input.categoryId, restaurantId: profile.id },
      });
      if (!category) throw new AppError(404, "NOT_FOUND", "Category not found");
    }
    const created = await prisma.restaurantItem.create({
      data: {
        restaurantId: profile.id,
        categoryId: input.categoryId ?? null,
        name: input.name,
        description: input.description ?? "",
        pricePaise: Math.round(input.price * 100),
        discountedPricePaise: input.discountedPrice ? Math.round(input.discountedPrice * 100) : null,
        imageUrl: input.image ?? null,
        isVeg: input.isVeg ?? true,
        prepTimeMinutes: input.prepTime ?? 20,
        tags: input.tags ?? [],
      },
    });
    await recordAudit({ action: "restaurant.item.created", entityType: "RestaurantItem", entityId: created.id, after: { name: created.name }, userId });
    return toItemDto(created);
  },

  async updateItem(
    userId: string,
    itemId: string,
    input: {
      name?: string;
      description?: string;
      price?: number;
      discountedPrice?: number | null;
      categoryId?: string | null;
      isVeg?: boolean;
      prepTime?: number;
      isAvailable?: boolean;
      isSoldOut?: boolean;
      image?: string | null;
    },
  ) {
    const profile = await this.ensureProfile(userId);
    const item = await prisma.restaurantItem.findFirst({ where: { id: itemId, restaurantId: profile.id } });
    if (!item) throw new AppError(404, "NOT_FOUND", "Dish not found");

    const data: Prisma.RestaurantItemUpdateInput = {};
    if (input.name !== undefined) data.name = input.name;
    if (input.description !== undefined) data.description = input.description;
    if (input.price !== undefined) data.pricePaise = Math.round(input.price * 100);
    if (input.discountedPrice !== undefined) {
      data.discountedPricePaise = input.discountedPrice === null ? null : Math.round(input.discountedPrice * 100);
    }
    if (input.categoryId !== undefined) {
      data.category = input.categoryId ? { connect: { id: input.categoryId } } : { disconnect: true };
    }
    if (input.isVeg !== undefined) data.isVeg = input.isVeg;
    if (input.prepTime !== undefined) data.prepTimeMinutes = input.prepTime;
    if (input.isAvailable !== undefined) data.isAvailable = input.isAvailable;
    if (input.isSoldOut !== undefined) data.isSoldOut = input.isSoldOut;
    if (input.image !== undefined) data.imageUrl = input.image;

    const updated = await prisma.restaurantItem.update({ where: { id: item.id }, data });
    return toItemDto(updated);
  },

  async orders(userId: string) {
    const profile = await this.ensureProfile(userId);
    const orders = await prisma.order.findMany({
      where: { businessId: profile.businessId },
      include: orderInclude,
      orderBy: { placedAt: "desc" },
      take: 200,
    });
    return orders.map(toOrderDto);
  },

  async transition(userId: string, orderId: string, action: string, reason?: string) {
    const profile = await this.ensureProfile(userId);
    const order = await prisma.order.findFirst({ where: { id: orderId, businessId: profile.businessId } });
    if (!order) throw new AppError(404, "NOT_FOUND", "Order not found");

    const target = ACTION_TARGET[action];
    if (!target) throw new AppError(400, "VALIDATION_ERROR", `Unknown action ${action}`);

    const now = new Date();
    const updated = await prisma.order.update({
      where: { id: order.id },
      data: {
        status: target,
        ...(target === "CONFIRMED" ? { confirmedAt: now } : {}),
        ...(target === "DELIVERED" ? { deliveredAt: now } : {}),
        ...(target === "CANCELLED" ? { cancelledAt: now, cancelReason: reason ?? "Rejected by restaurant" } : {}),
        statusHistory: {
          create: { status: target, note: reason ?? `Restaurant ${action.toLowerCase()}`, changedByUserId: userId },
        },
      },
      include: orderInclude,
    });

    const dto = toOrderDto(updated);
    emitToUser(profile.ownerUserId, "restaurant:order_updated", dto);
    emitToUser(updated.customerId, "restaurant:order_updated", dto);
    emitToOrder(updated.id, "restaurant:order_updated", dto);
    await recordAudit({ action: `restaurant.order.${action.toLowerCase()}`, entityType: "Order", entityId: updated.id, after: { status: target }, userId });
    return dto;
  },

  /** Push a newly placed order to the restaurant console in real time. */
  async notifyNewOrder(orderId: string) {
    const order = await prisma.order.findUnique({ where: { id: orderId }, include: orderInclude });
    if (!order?.businessId) return;
    const profile = await prisma.restaurantProfile.findUnique({ where: { businessId: order.businessId } });
    if (!profile) return;
    const dto = toOrderDto(order);
    emitToUser(profile.ownerUserId, "restaurant:new_order", dto);
    emitToUser(profile.ownerUserId, "restaurant:order_updated", dto);
  },

  async analytics(userId: string, period: string) {
    const profile = await this.ensureProfile(userId);
    const start = periodStart(period);
    const orders = await prisma.order.findMany({
      where: {
        businessId: profile.businessId,
        placedAt: { gte: start },
        status: { notIn: ["CANCELLED", "REFUNDED", "RETURNED"] },
      },
      include: orderInclude,
      orderBy: { placedAt: "asc" },
    });

    let revenuePaise = 0;
    let pendingPaise = 0;
    let paidPaise = 0;
    const tally = new Map<string, { orders: number; revenuePaise: number }>();
    const byDay = new Map<string, number>();

    for (const order of orders) {
      if (order.status === "DELIVERED") {
        revenuePaise += order.totalPaise;
        if (order.paymentStatus === "PENDING") pendingPaise += order.totalPaise;
        else paidPaise += order.totalPaise;
      }
      for (const item of order.items) {
        const entry = tally.get(item.productName) ?? { orders: 0, revenuePaise: 0 };
        entry.orders += item.quantity;
        entry.revenuePaise += item.lineTotalPaise;
        tally.set(item.productName, entry);
      }
      const label = order.placedAt.toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
      byDay.set(label, (byDay.get(label) ?? 0) + order.totalPaise);
    }

    const commissionPercent = 12;
    return {
      totalOrders: orders.length,
      totalRevenue: money(revenuePaise),
      avgOrderValue: orders.length ? money(Math.round(revenuePaise / orders.length)) : 0,
      commission: money(Math.round((revenuePaise * commissionPercent) / 100)),
      pendingSettlement: money(pendingPaise),
      paidSettlement: money(paidPaise),
      bestSellers: [...tally.entries()]
        .sort((a, b) => b[1].orders - a[1].orders)
        .slice(0, 5)
        .map(([name, entry]) => ({ name, orders: entry.orders, revenue: money(entry.revenuePaise) })),
      revenueByDay: [...byDay.entries()].map(([label, paise]) => ({ label, amount: money(paise) })),
    };
  },

  /** Public restaurant-owner application submitted from the sign-up flow. */
  async apply(input: {
    ownerName: string;
    email: string;
    restaurantName: string;
    address: string;
    city: string;
    phone?: string;
    cuisines?: string[];
    openTime?: string;
    closeTime?: string;
    documents?: { key: string; name: string }[];
  }) {
    const email = input.email.trim().toLowerCase();
    const user = await prisma.user.upsert({
      where: { email },
      update: { fullName: input.ownerName },
      create: {
        fullName: input.ownerName,
        email,
        phone: input.phone ?? null,
        accountType: "BUSINESS",
        status: "PENDING",
      },
    });

    const existing = await prisma.restaurantProfile.findFirst({ where: { ownerUserId: user.id } });
    if (existing) {
      throw new AppError(409, "CONFLICT", "An application for this email is already being reviewed");
    }

    const business = await prisma.business.create({
      data: {
        ownerUserId: user.id,
        legalName: input.restaurantName,
        tradeName: input.restaurantName,
        businessType: "RESTAURANT",
        contactEmail: email,
        contactPhone: input.phone ?? "",
        verificationStatus: "PENDING",
      },
    });

    const profile = await prisma.restaurantProfile.create({
      data: {
        businessId: business.id,
        ownerUserId: user.id,
        addressLine: input.address,
        city: input.city,
        cuisines: input.cuisines ?? [],
        openTime: input.openTime ?? null,
        closeTime: input.closeTime ?? null,
        documents: input.documents ?? [],
      },
    });

    await recordAudit({ action: "restaurant.application.submitted", entityType: "RestaurantProfile", entityId: profile.id, after: { email }, userId: user.id });
    return { id: profile.id, businessId: business.id, status: "PENDING" };
  },
};
