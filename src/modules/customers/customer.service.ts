import { prisma } from "../../config/prisma";
import { AppError } from "../../common/errors";
import { addressService } from "./address.service";
import { recordAudit } from "../../middleware/audit";
import type { Prisma } from "@prisma/client";

export const customerService = {
  async list(params: { page: number; pageSize: number; search?: string; accountType?: string; status?: string }) {
    const where: Prisma.UserWhereInput = {
      deletedAt: null,
      ...(params.accountType ? { accountType: params.accountType as never } : {}),
      ...(params.status ? { status: params.status as never } : {}),
      ...(params.search
        ? {
            OR: [
              { fullName: { contains: params.search, mode: "insensitive" } },
              { phone: { contains: params.search } },
              { email: { contains: params.search, mode: "insensitive" } },
            ],
          }
        : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.user.findMany({
        where,
        include: {
          customerProfile: true,
          ownedBusinesses: { select: { id: true, legalName: true, verificationStatus: true, creditStatus: true } },
          _count: { select: { orders: true, addresses: true } },
        },
        orderBy: { createdAt: "desc" },
        skip: (params.page - 1) * params.pageSize,
        take: params.pageSize,
      }),
      prisma.user.count({ where }),
    ]);
    return {
      items: rows.map((row) => ({
        id: row.id,
        fullName: row.fullName,
        email: row.email,
        phone: row.phone,
        accountType: row.accountType,
        status: row.status,
        createdAt: row.createdAt.toISOString(),
        lastLoginAt: row.lastLoginAt?.toISOString() ?? null,
        orderCount: row._count.orders,
        addressCount: row._count.addresses,
        businesses: row.ownedBusinesses,
      })),
      total,
    };
  },

  async get(id: string) {
    const user = await prisma.user.findUnique({
      where: { id },
      include: {
        customerProfile: true,
        addresses: { where: { deletedAt: null } },
        ownedBusinesses: { include: { creditAccount: true, documents: true } },
        orders: { orderBy: { placedAt: "desc" }, take: 20, include: { items: true } },
        _count: { select: { orders: true, bookings: true } },
      },
    });
    if (!user) throw AppError.notFound("Customer");
    const spend = await prisma.order.aggregate({
      where: { customerId: id, paymentStatus: "CAPTURED" },
      _sum: { totalPaise: true },
    });
    return {
      id: user.id,
      fullName: user.fullName,
      email: user.email,
      phone: user.phone,
      accountType: user.accountType,
      status: user.status,
      createdAt: user.createdAt.toISOString(),
      profile: user.customerProfile,
      addresses: user.addresses.map((a) => addressService.toDto(a)),
      businesses: user.ownedBusinesses,
      recentOrders: user.orders.map((order) => ({
        id: order.id,
        orderNumber: order.orderNumber,
        status: order.status,
        totalPaise: order.totalPaise,
        placedAt: order.placedAt.toISOString(),
        itemCount: order.items.length,
      })),
      stats: {
        orderCount: user._count.orders,
        bookingCount: user._count.bookings,
        lifetimeSpendPaise: spend._sum.totalPaise ?? 0,
      },
    };
  },

  async setStatus(id: string, status: "ACTIVE" | "SUSPENDED", actorId: string, note?: string) {
    const existing = await prisma.user.findUnique({ where: { id } });
    if (!existing) throw AppError.notFound("Customer");
    const updated = await prisma.user.update({ where: { id }, data: { status } });
    if (status === "SUSPENDED") {
      await prisma.refreshToken.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
    }
    await recordAudit({ action: "customer.status", entityType: "User", entityId: id, before: { status: existing.status }, after: { status, note }, userId: actorId });
    return { id: updated.id, status: updated.status };
  },

  async me(userId: string) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: {
        customerProfile: true,
        addresses: { where: { deletedAt: null }, orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }] },
        ownedBusinesses: { include: { creditAccount: true, documents: true } },
        _count: { select: { orders: true, bookings: true } },
      },
    });
    if (!user) throw AppError.notFound("Profile");
    return {
      id: user.id,
      fullName: user.fullName,
      email: user.email,
      phone: user.phone,
      accountType: user.accountType,
      avatarUrl: user.avatarUrl,
      addresses: user.addresses.map((a) => addressService.toDto(a)),
      businesses: user.ownedBusinesses,
      stats: { orderCount: user._count.orders, bookingCount: user._count.bookings },
    };
  },

  async updateMe(userId: string, input: { fullName?: string; email?: string | null; avatarUrl?: string | null }) {
    if (input.email) {
      const existing = await prisma.user.findUnique({ where: { email: input.email } });
      if (existing && existing.id !== userId) throw AppError.conflict("This email is already in use");
    }
    const updated = await prisma.user.update({
      where: { id: userId },
      data: {
        ...(input.fullName ? { fullName: input.fullName } : {}),
        ...(input.email !== undefined ? { email: input.email } : {}),
        ...(input.avatarUrl !== undefined ? { avatarUrl: input.avatarUrl } : {}),
      },
    });
    return { id: updated.id, fullName: updated.fullName, email: updated.email, avatarUrl: updated.avatarUrl };
  },
};
