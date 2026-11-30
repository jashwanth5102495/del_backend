import { prisma } from "../../config/prisma";
import { buildMeta } from "../../common/pagination";
import { toCsv } from "../../common/csv";
import type { DashboardSummary, OrderDto } from "@flp/shared-types";
import { toOrderDto } from "../orders/order.mapper";

function monthKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function dayKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export const reportService = {
  async dashboard(): Promise<DashboardSummary> {
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const trendStart = new Date(Date.now() - 6 * 24 * 60 * 60 * 1000);
    const revenueTrendStart = new Date(now.getFullYear(), now.getMonth() - 5, 1);

    const [
      revenue,
      monthlyRevenue,
      totalOrders,
      b2cOrders,
      b2bOrders,
      logisticsBookings,
      activeDeliveries,
      totalCustomers,
      registeredBusinesses,
      activeDrivers,
      totalVehicles,
      pendingPartners,
      pendingBusinesses,
      delivered,
      cancelled,
      recentOrders,
      trendOrders,
      revenueOrders,
      activeBookings,
    ] = await Promise.all([
      prisma.payment.aggregate({ where: { status: "CAPTURED" }, _sum: { amountPaise: true } }),
      prisma.payment.aggregate({ where: { status: "CAPTURED", capturedAt: { gte: monthStart } }, _sum: { amountPaise: true } }),
      prisma.order.count(),
      prisma.order.count({ where: { orderType: "B2C" } }),
      prisma.order.count({ where: { orderType: { in: ["B2B", "WHOLESALE", "FACTORY"] } } }),
      prisma.transportBooking.count(),
      prisma.transportBooking.count({ where: { status: { in: ["PARTNER_ACCEPTED", "EN_ROUTE_PICKUP", "AT_PICKUP", "LOADED", "IN_TRANSIT", "NEARING_DESTINATION"] } } }),
      prisma.user.count({ where: { deletedAt: null } }),
      prisma.business.count(),
      prisma.partnerProfile.count({ where: { isOnline: true } }),
      prisma.vehicle.count({ where: { isActive: true } }),
      prisma.partnerProfile.count({ where: { status: "PENDING_VERIFICATION" } }),
      prisma.business.count({ where: { verificationStatus: { in: ["PENDING", "UNDER_REVIEW"] } } }),
      prisma.order.count({ where: { status: "DELIVERED" } }),
      prisma.order.count({ where: { status: "CANCELLED" } }),
      prisma.order.findMany({ include: { items: true, customer: { select: { fullName: true } }, business: { select: { legalName: true } }, shipments: true, statusHistory: true }, orderBy: { placedAt: "desc" }, take: 8 }),
      prisma.order.findMany({ where: { placedAt: { gte: trendStart } }, select: { placedAt: true, orderType: true } }),
      prisma.order.findMany({ where: { placedAt: { gte: revenueTrendStart } }, select: { placedAt: true, totalPaise: true, paymentStatus: true } }),
      prisma.transportBooking.findMany({
        where: { status: { in: ["PENDING_ASSIGNMENT", "SEARCHING_PARTNER", "ASSIGNED", "PARTNER_ACCEPTED", "EN_ROUTE_PICKUP", "AT_PICKUP", "LOADED", "IN_TRANSIT", "NEARING_DESTINATION"] } },
        include: { stops: { orderBy: { sequence: "asc" } }, cargo: true, vehicleCategory: true, assignments: { where: { status: "ACCEPTED" }, include: { partner: { include: { user: { select: { fullName: true, phone: true } } } } } } },
        orderBy: { createdAt: "desc" },
        take: 6,
      }),
    ]);

    const trendMap = new Map<string, { b2c: number; b2b: number }>();
    for (let i = 6; i >= 0; i -= 1) {
      const date = new Date(Date.now() - i * 24 * 60 * 60 * 1000);
      trendMap.set(dayKey(date), { b2c: 0, b2b: 0 });
    }
    for (const order of trendOrders) {
      const entry = trendMap.get(dayKey(order.placedAt));
      if (!entry) continue;
      if (order.orderType === "B2C") entry.b2c += 1;
      else entry.b2b += 1;
    }

    const revenueMap = new Map<string, number>();
    for (let i = 5; i >= 0; i -= 1) {
      const date = new Date(now.getFullYear(), now.getMonth() - i, 1);
      revenueMap.set(monthKey(date), 0);
    }
    for (const order of revenueOrders) {
      if (order.paymentStatus !== "CAPTURED") continue;
      const key = monthKey(order.placedAt);
      revenueMap.set(key, (revenueMap.get(key) ?? 0) + order.totalPaise);
    }

    return {
      revenuePaise: revenue._sum.amountPaise ?? 0,
      monthlyRevenuePaise: monthlyRevenue._sum.amountPaise ?? 0,
      totalOrders,
      b2cOrders,
      b2bOrders,
      logisticsBookings,
      activeDeliveries,
      totalCustomers,
      registeredBusinesses,
      activeDrivers,
      totalVehicles,
      pendingVerifications: pendingPartners + pendingBusinesses,
      deliveryPerformancePercent: totalOrders === 0 ? 0 : Math.round((delivered / (delivered + cancelled || 1)) * 100),
      orderTrend: [...trendMap.entries()].map(([date, value]) => ({ date, ...value })),
      revenueTrend: [...revenueMap.entries()].map(([month, revenuePaise]) => ({ month, revenuePaise })),
      recentOrders: recentOrders.map((order) => toOrderDto(order as never)),
      activeBookings: activeBookings.map((booking) => ({
        id: booking.id,
        bookingNumber: booking.bookingNumber,
        bookingType: booking.bookingType,
        status: booking.status,
        vehicleCategoryId: booking.vehicleCategoryId,
        vehicleCategoryName: booking.vehicleCategory?.name ?? null,
        customerId: booking.customerId,
        cargo: {
          cargoCategory: booking.cargo?.cargoCategory ?? "",
          description: booking.cargo?.description ?? "",
          weightKg: booking.cargo?.weightKg ?? 0,
          quantity: booking.cargo?.quantity ?? 0,
          isFragile: booking.cargo?.isFragile ?? false,
          requiresRefrigeration: booking.cargo?.requiresRefrigeration ?? false,
        },
        stops: booking.stops.map((s) => ({
          id: s.id,
          sequence: s.sequence,
          type: s.type,
          contactName: s.contactName,
          contactPhone: s.contactPhone,
          addressLine: s.addressLine,
          city: s.city,
          state: s.state,
          pincode: s.pincode,
          latitude: s.latitude,
          longitude: s.longitude,
        })),
        distanceKm: booking.distanceKm,
        estimatedDurationMinutes: booking.estimatedDurationMinutes,
        vehicleCount: booking.vehicleCount,
        baseFarePaise: booking.baseFarePaise,
        distanceFarePaise: booking.distanceFarePaise,
        weightFarePaise: booking.weightFarePaise,
        loadingChargePaise: booking.loadingChargePaise,
        waitingChargePaise: booking.waitingChargePaise,
        platformFeePaise: booking.platformFeePaise,
        taxPaise: booking.taxPaise,
        totalPaise: booking.totalPaise,
        partnerEarningPaise: booking.partnerEarningPaise,
        platformCommissionPaise: booking.platformCommissionPaise,
        paymentMethod: booking.paymentMethod,
        createdAt: booking.createdAt.toISOString(),
        assignedPartner: booking.assignments[0]
          ? {
              id: booking.assignments[0].partner.id,
              userId: booking.assignments[0].partner.userId,
              fullName: booking.assignments[0].partner.user.fullName,
              phone: booking.assignments[0].partner.user.phone ?? "",
              rating: booking.assignments[0].partner.rating,
              totalTrips: booking.assignments[0].partner.totalTrips,
              status: booking.assignments[0].partner.status,
              isOnline: booking.assignments[0].partner.isOnline,
            }
          : null,
        timeline: [],
        tracking: null,
      })) as unknown as DashboardSummary["activeBookings"],
    };
  },

  async ordersReport(from: Date, to: Date) {
    const [byStatus, byType, totals] = await Promise.all([
      prisma.order.groupBy({ by: ["status"], where: { placedAt: { gte: from, lte: to } }, _count: true, _sum: { totalPaise: true } }),
      prisma.order.groupBy({ by: ["orderType"], where: { placedAt: { gte: from, lte: to } }, _count: true, _sum: { totalPaise: true } }),
      prisma.order.aggregate({ where: { placedAt: { gte: from, lte: to } }, _sum: { totalPaise: true, taxPaise: true, discountPaise: true }, _count: true }),
    ]);
    return {
      byStatus: byStatus.map((row) => ({ status: row.status, count: row._count, amountPaise: row._sum.totalPaise ?? 0 })),
      byType: byType.map((row) => ({ type: row.orderType, count: row._count, amountPaise: row._sum.totalPaise ?? 0 })),
      totals: { count: totals._count, revenuePaise: totals._sum.totalPaise ?? 0, taxPaise: totals._sum.taxPaise ?? 0, discountPaise: totals._sum.discountPaise ?? 0 },
    };
  },

  async revenueReport(from: Date, to: Date) {
    const [captured, refunded, commissions, payouts, byMethod] = await Promise.all([
      prisma.payment.aggregate({ where: { status: "CAPTURED", createdAt: { gte: from, lte: to } }, _sum: { amountPaise: true }, _count: true }),
      prisma.refund.aggregate({ where: { createdAt: { gte: from, lte: to } }, _sum: { amountPaise: true }, _count: true }),
      prisma.commission.aggregate({ where: { createdAt: { gte: from, lte: to } }, _sum: { commissionPaise: true } }),
      prisma.payout.aggregate({ where: { status: "PAID", processedAt: { gte: from, lte: to } }, _sum: { amountPaise: true } }),
      prisma.payment.groupBy({ by: ["method"], where: { createdAt: { gte: from, lte: to } }, _sum: { amountPaise: true }, _count: true }),
    ]);
    return {
      capturedPaise: captured._sum.amountPaise ?? 0,
      capturedCount: captured._count,
      refundedPaise: refunded._sum.amountPaise ?? 0,
      refundCount: refunded._count,
      netRevenuePaise: (captured._sum.amountPaise ?? 0) - (refunded._sum.amountPaise ?? 0),
      platformCommissionPaise: commissions._sum.commissionPaise ?? 0,
      payoutsPaise: payouts._sum.amountPaise ?? 0,
      byMethod: byMethod.map((row) => ({ method: row.method, amountPaise: row._sum.amountPaise ?? 0, count: row._count })),
    };
  },

  async logisticsReport(from: Date, to: Date) {
    const [byStatus, totals, distance, routes] = await Promise.all([
      prisma.transportBooking.groupBy({ by: ["status"], where: { createdAt: { gte: from, lte: to } }, _count: true, _sum: { totalPaise: true } }),
      prisma.transportBooking.aggregate({ where: { createdAt: { gte: from, lte: to } }, _sum: { totalPaise: true, distanceKm: true, platformCommissionPaise: true }, _count: true }),
      prisma.transportBooking.aggregate({ where: { status: { in: ["DELIVERED", "COMPLETED"] }, createdAt: { gte: from, lte: to } }, _avg: { distanceKm: true } }),
      prisma.bookingStop.findMany({
        where: { type: { in: ["PICKUP", "DROPOFF"] }, booking: { createdAt: { gte: from, lte: to } } },
        select: { bookingId: true, type: true, city: true },
        take: 2000,
      }),
    ]);
    const routeMap = new Map<string, number>();
    const byBooking = new Map<string, { pickup?: string; dropoff?: string }>();
    for (const stop of routes) {
      const entry = byBooking.get(stop.bookingId) ?? {};
      if (stop.type === "PICKUP") entry.pickup = stop.city;
      if (stop.type === "DROPOFF") entry.dropoff = stop.city;
      byBooking.set(stop.bookingId, entry);
    }
    for (const entry of byBooking.values()) {
      if (!entry.pickup || !entry.dropoff) continue;
      const key = `${entry.pickup} → ${entry.dropoff}`;
      routeMap.set(key, (routeMap.get(key) ?? 0) + 1);
    }
    return {
      byStatus: byStatus.map((row) => ({ status: row.status, count: row._count, amountPaise: row._sum.totalPaise ?? 0 })),
      totals: {
        count: totals._count,
        revenuePaise: totals._sum.totalPaise ?? 0,
        distanceKm: Math.round((totals._sum.distanceKm ?? 0) * 10) / 10,
        commissionPaise: totals._sum.platformCommissionPaise ?? 0,
      },
      averageTripKm: Math.round((distance._avg.distanceKm ?? 0) * 10) / 10,
      topRoutes: [...routeMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([route, count]) => ({ route, count })),
    };
  },

  async partnerReport(from: Date, to: Date) {
    const partners = await prisma.partnerProfile.findMany({
      include: {
        user: { select: { fullName: true } },
        commissions: { where: { createdAt: { gte: from, lte: to } }, select: { commissionPaise: true, partnerEarningPaise: true } },
        assignments: { where: { status: "ACCEPTED", assignedAt: { gte: from, lte: to } }, select: { id: true } },
        _count: { select: { payouts: true } },
      },
      take: 200,
    });
    return partners
      .map((partner) => ({
        id: partner.id,
        name: partner.user.fullName,
        status: partner.status,
        rating: partner.rating,
        trips: partner.assignments.length,
        completedTrips: partner.completedTrips,
        commissionPaise: partner.commissions.reduce((sum, c) => sum + c.commissionPaise, 0),
        earningsPaise: partner.commissions.reduce((sum, c) => sum + c.partnerEarningPaise, 0),
        payouts: partner._count.payouts,
      }))
      .sort((a, b) => b.earningsPaise - a.earningsPaise);
  },

  async inventoryReport() {
    const inventory = await prisma.inventory.findMany({
      include: { product: { select: { name: true, sku: true, unit: true } }, warehouse: { select: { name: true } }, batches: true },
    });
    return {
      skus: inventory.length,
      onHandQty: inventory.reduce((sum, row) => sum + row.onHandQty, 0),
      reservedQty: inventory.reduce((sum, row) => sum + row.reservedQty, 0),
      lowStock: inventory.filter((row) => row.onHandQty - row.reservedQty <= row.reorderLevel).length,
      expiringBatches: inventory
        .flatMap((row) => row.batches)
        .filter((batch) => batch.expiresAt && batch.expiresAt.getTime() < Date.now() + 30 * 24 * 60 * 60 * 1000)
        .map((batch) => ({ batchNumber: batch.batchNumber, quantity: batch.quantity, expiresAt: batch.expiresAt?.toISOString() ?? null })),
      rows: inventory.map((row) => ({
        product: row.product.name,
        sku: row.product.sku,
        warehouse: row.warehouse.name,
        onHandQty: row.onHandQty,
        reservedQty: row.reservedQty,
        availableQty: row.onHandQty - row.reservedQty,
      })),
    };
  },

  async exportCsv(resource: "orders" | "bookings" | "payments" | "partners", from: Date, to: Date): Promise<{ filename: string; csv: string }> {
    if (resource === "orders") {
      const orders = await prisma.order.findMany({
        where: { placedAt: { gte: from, lte: to } },
        include: { customer: { select: { fullName: true } }, business: { select: { legalName: true } } },
        orderBy: { placedAt: "desc" },
        take: 5000,
      });
      return {
        filename: `orders-${from.toISOString().slice(0, 10)}.csv`,
        csv: toCsv(
          orders.map((o) => ({
            orderNumber: o.orderNumber,
            date: o.placedAt.toISOString(),
            type: o.orderType,
            status: o.status,
            paymentStatus: o.paymentStatus,
            paymentMethod: o.paymentMethod,
            customer: o.customer.fullName,
            business: o.business?.legalName ?? "",
            subtotal: (o.subtotalPaise / 100).toFixed(2),
            tax: (o.taxPaise / 100).toFixed(2),
            discount: (o.discountPaise / 100).toFixed(2),
            total: (o.totalPaise / 100).toFixed(2),
          })),
        ),
      };
    }
    if (resource === "bookings") {
      const bookings = await prisma.transportBooking.findMany({
        where: { createdAt: { gte: from, lte: to } },
        include: { vehicleCategory: true, cargo: true, customer: { select: { fullName: true } } },
        orderBy: { createdAt: "desc" },
        take: 5000,
      });
      return {
        filename: `bookings-${from.toISOString().slice(0, 10)}.csv`,
        csv: toCsv(
          bookings.map((b) => ({
            bookingNumber: b.bookingNumber,
            date: b.createdAt.toISOString(),
            status: b.status,
            type: b.bookingType,
            customer: b.customer.fullName,
            vehicle: b.vehicleCategory.name,
            distanceKm: b.distanceKm,
            cargoKg: b.cargo?.weightKg ?? 0,
            total: (b.totalPaise / 100).toFixed(2),
            partnerEarning: (b.partnerEarningPaise / 100).toFixed(2),
            commission: (b.platformCommissionPaise / 100).toFixed(2),
          })),
        ),
      };
    }
    if (resource === "payments") {
      const payments = await prisma.payment.findMany({
        where: { createdAt: { gte: from, lte: to } },
        include: { customer: { select: { fullName: true } } },
        orderBy: { createdAt: "desc" },
        take: 5000,
      });
      return {
        filename: `payments-${from.toISOString().slice(0, 10)}.csv`,
        csv: toCsv(
          payments.map((p) => ({
            paymentNumber: p.paymentNumber,
            date: p.createdAt.toISOString(),
            customer: p.customer.fullName,
            method: p.method,
            status: p.status,
            amount: (p.amountPaise / 100).toFixed(2),
            refunded: (p.refundedPaise / 100).toFixed(2),
            providerPaymentId: p.providerPaymentId ?? "",
          })),
        ),
      };
    }
    const partners = await prisma.partnerProfile.findMany({
      include: { user: { select: { fullName: true, phone: true } }, vehicles: true, wallet: true },
      take: 5000,
    });
    return {
      filename: `partners-${from.toISOString().slice(0, 10)}.csv`,
      csv: toCsv(
        partners.map((p) => ({
          name: p.user.fullName,
          phone: p.user.phone ?? "",
          status: p.status,
          online: p.isOnline,
          rating: p.rating,
          trips: p.completedTrips,
          vehicle: p.vehicles[0]?.registrationNumber ?? "",
          walletBalance: ((p.wallet?.balancePaise ?? 0) / 100).toFixed(2),
        })),
      ),
    };
  },

  buildMeta,
};
