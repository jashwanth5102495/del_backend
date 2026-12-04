import { prisma } from "../../config/prisma";
import { AppError } from "../../common/errors";
import { logger } from "../../config/logger";
import { distributeProportionally, percentOf } from "../../common/money";
import { orderNumber, shipmentNumber } from "../../common/ids";
import { pricingService } from "../pricing/pricing.service";
import { evaluateCoupon, redeemCoupon } from "../promotions/coupon.service";
import { cartService, orderTypeFor } from "../cart/cart.service";
import { addressService } from "../customers/address.service";
import { appendTrackingEvent } from "../tracking/timeline.service";
import { notifyUser } from "../notifications/notification.service";
import { recordAudit } from "../../middleware/audit";
import { bookingNumber } from "../../common/ids";
import { assertOrderTransition } from "./order.utils";
import { addressSnapshot } from "./order.utils";
import { orderInclude, toOrderDto, type OrderRecord } from "./order.mapper";
import type { AccountType, OrderDto, OrderStatus } from "@flp/shared-types";
import type { Prisma } from "@prisma/client";

interface CheckoutInput {
  addressId: string;
  paymentMethod: "COD" | "RAZORPAY" | "CREDIT_ACCOUNT";
  couponCode?: string | null;
  scheduledFor?: string | null;
  customerNote?: string | null;
  idempotencyKey?: string;
}

interface AllocationLeg {
  inventoryId: string;
  warehouseId: string;
  productId: string;
  quantity: number;
}

async function resolveBusiness(userId: string, accountType: AccountType) {
  if (accountType === "INDIVIDUAL") return null;
  const business = await prisma.business.findFirst({
    where: { ownerUserId: userId },
    include: { creditAccount: true },
  });
  if (!business) throw AppError.unprocessable("Complete your business profile before placing a business order");
  return business;
}

export const orderService = {
  async checkout(userId: string, accountType: AccountType, input: CheckoutInput): Promise<OrderDto> {
    if (input.idempotencyKey) {
      const existing = await prisma.order.findFirst({ where: { customerId: userId, idempotencyKey: input.idempotencyKey } });
      if (existing) {
        const full = await prisma.order.findUniqueOrThrow({ where: { id: existing.id }, include: orderInclude });
        return toOrderDto(full);
      }
    }

    const cart = await prisma.cart.findUnique({ where: { userId }, include: { items: true } });
    if (!cart || cart.items.length === 0) throw AppError.badRequest("Your cart is empty");

    const address = await addressService.requireOwned(userId, input.addressId);
    const business = await resolveBusiness(userId, accountType);
    const orderType = orderTypeFor(accountType);

    const priced = await pricingService.priceCartItems(
      cart.items.map((item) => ({ productId: item.productId, quantity: item.quantity })),
      accountType,
    );

    const couponCode = input.couponCode ?? cart.couponCode;
    const coupon = couponCode
      ? await evaluateCoupon({ code: couponCode, userId, subtotalPaise: priced.subtotalPaise, orderType })
      : null;
    const discountPaise = coupon?.discountPaise ?? 0;

    // Allocate stock across warehouses so an order can ship from multiple locations.
    const allocations: AllocationLeg[] = [];
    const shortages: string[] = [];
    for (const line of priced.lines) {
      const inventories = await prisma.inventory.findMany({
        where: { productId: line.productId },
        orderBy: { onHandQty: "desc" },
      });
      let remaining = line.quantity;
      for (const inventory of inventories) {
        if (remaining <= 0) break;
        const available = Math.max(0, inventory.onHandQty - inventory.reservedQty);
        if (available <= 0) continue;
        const take = Math.min(available, remaining);
        allocations.push({ inventoryId: inventory.id, warehouseId: inventory.warehouseId, productId: line.productId, quantity: take });
        remaining -= take;
      }
      if (remaining > 0) shortages.push(`${line.productName} (short by ${remaining} ${line.unit})`);
    }
    if (shortages.length > 0) {
      throw AppError.unprocessable(`Insufficient stock: ${shortages.join(", ")}`);
    }

    // Delivery fee: configured service area rate, waived above the threshold.
    const serviceArea = await prisma.serviceArea.findFirst({
      where: { city: address.city, isActive: true },
      orderBy: { createdAt: "asc" },
    });
    const deliveryFeePaise = serviceArea && priced.subtotalPaise - discountPaise >= serviceArea.freeDeliveryThresholdPaise
      ? 0
      : serviceArea?.deliveryFeePaise ?? 0;

    const discountShares = distributeProportionally(
      discountPaise,
      priced.lines.map((line) => line.lineSubtotalPaise),
    );
    const taxPaise = priced.lines.reduce((sum, line, index) => {
      const taxableLine = Math.max(0, line.lineSubtotalPaise - (discountShares[index] ?? 0));
      return sum + percentOf(taxableLine, line.taxPercent);
    }, 0);
    const totalPaise = Math.max(0, priced.subtotalPaise - discountPaise) + taxPaise + deliveryFeePaise;

    // Payment method guards.
    let creditAccountId: string | null = null;
    if (input.paymentMethod === "CREDIT_ACCOUNT") {
      if (!business?.creditAccount || business.creditAccount.status !== "APPROVED") {
        throw AppError.unprocessable("Your business does not have an approved credit account");
      }
      const available = business.creditAccount.limitPaise - business.creditAccount.usedPaise;
      if (totalPaise > available) throw AppError.unprocessable("This order exceeds your available business credit");
      creditAccountId = business.creditAccount.id;
    }
    if (input.paymentMethod === "RAZORPAY") {
      const { featureFlags } = await import("../../config/env");
      if (!featureFlags.onlinePayments) {
        throw AppError.integrationNotConfigured("Online payments (Razorpay)");
      }
    }

    const created = await prisma.$transaction(async (tx) => {
      const order = await tx.order.create({
        data: {
          orderNumber: orderNumber(),
          orderType,
          status: input.paymentMethod === "RAZORPAY" ? "PENDING_PAYMENT" : "PLACED",
          paymentStatus: input.paymentMethod === "CREDIT_ACCOUNT" ? "AUTHORIZED" : "PENDING",
          paymentMethod: input.paymentMethod,
          customerId: userId,
          businessId: business?.id ?? null,
          addressSnapshot: addressSnapshot(address),
          subtotalPaise: priced.subtotalPaise,
          discountPaise,
          taxPaise,
          deliveryFeePaise,
          totalPaise,
          couponCode: coupon?.code ?? null,
          customerNote: input.customerNote ?? null,
          scheduledFor: input.scheduledFor ? new Date(input.scheduledFor) : null,
          idempotencyKey: input.idempotencyKey ?? null,
          createdByUserId: userId,
          items: {
            create: priced.lines.map((line, index) => ({
              productId: line.productId,
              productName: line.productName,
              sku: line.sku,
              unit: line.unit,
              quantity: line.quantity,
              unitPricePaise: line.unitPricePaise,
              priceTier: line.tier,
              taxPercent: line.taxPercent,
              taxPaise: percentOf(Math.max(0, line.lineSubtotalPaise - (discountShares[index] ?? 0)), line.taxPercent),
              lineTotalPaise: line.lineSubtotalPaise,
            })),
          },
          statusHistory: {
            create: { status: input.paymentMethod === "RAZORPAY" ? "PENDING_PAYMENT" : "PLACED", note: "Order placed", changedByUserId: userId },
          },
        },
        include: { items: true },
      });

      // Reserve stock and record movements.
      for (const leg of allocations) {
        await tx.inventory.update({ where: { id: leg.inventoryId }, data: { reservedQty: { increment: leg.quantity } } });
        await tx.stockMovement.create({
          data: {
            inventoryId: leg.inventoryId,
            type: "RESERVATION",
            quantity: leg.quantity,
            referenceType: "ORDER",
            referenceId: order.id,
            createdByUserId: userId,
          },
        });
      }

      // One shipment per warehouse, with the items it will fulfil.
      const byWarehouse = new Map<string, AllocationLeg[]>();
      for (const leg of allocations) {
        const list = byWarehouse.get(leg.warehouseId) ?? [];
        list.push(leg);
        byWarehouse.set(leg.warehouseId, list);
      }
      for (const [warehouseId, legs] of byWarehouse) {
        const shipment = await tx.shipment.create({
          data: {
            shipmentNumber: shipmentNumber(),
            orderId: order.id,
            warehouseId,
            status: input.paymentMethod === "RAZORPAY" ? "PENDING_PAYMENT" : "PLACED",
          },
        });
        for (const leg of legs) {
          const orderItem = order.items.find((item) => item.productId === leg.productId);
          if (orderItem) {
            await tx.shipmentItem.create({ data: { shipmentId: shipment.id, orderItemId: orderItem.id, quantity: leg.quantity } });
          }
        }
      }

      await tx.payment.create({
        data: {
          paymentNumber: `PAY-${order.orderNumber.slice(4)}`,
          orderId: order.id,
          customerId: userId,
          method: input.paymentMethod,
          status: input.paymentMethod === "CREDIT_ACCOUNT" ? "AUTHORIZED" : "PENDING",
          amountPaise: totalPaise,
          ...(input.paymentMethod === "CREDIT_ACCOUNT" ? { capturedAt: new Date() } : {}),
        },
      });

      if (creditAccountId) {
        await tx.businessCreditAccount.update({ where: { id: creditAccountId }, data: { usedPaise: { increment: totalPaise } } });
      }

      if (coupon) {
        await tx.couponRedemption.create({ data: { couponId: coupon.couponId, userId, orderId: order.id } });
        await tx.coupon.update({ where: { id: coupon.couponId }, data: { usedCount: { increment: 1 } } });
      }

      await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
      await tx.cart.update({ where: { id: cart.id }, data: { couponCode: null } });

      return order;
    });

    await recordAudit({ action: "order.created", entityType: "Order", entityId: created.id, after: { totalPaise, orderType }, userId });

    // Push the new order straight to the restaurant console when it belongs to one.
    await import("../restaurants/restaurant.service")
      .then(({ restaurantService }) => restaurantService.notifyNewOrder(created.id))
      .catch((error) => logger.warn({ err: error, orderId: created.id }, "restaurant order notification skipped"));

    if (input.paymentMethod !== "RAZORPAY") {
      await import("../invoices/invoice.service")
        .then(({ invoiceService }) => invoiceService.ensureForOrder(created.id))
        .catch((error) => logger.warn({ err: error, orderId: created.id }, "invoice creation deferred"));
    }

    await notifyUser({
      userId,
      title: "Order placed",
      body: `Your order ${created.orderNumber} has been placed for ₹${(totalPaise / 100).toFixed(2)}.`,
      type: "ORDER",
      data: { orderId: created.id },
      push: true,
    });

    const full = await prisma.order.findUniqueOrThrow({ where: { id: created.id }, include: orderInclude });
    return toOrderDto(full);
  },

  async list(params: {
    userId?: string;
    accountType?: AccountType;
    isStaff: boolean;
    filters: {
      status?: string;
      orderType?: string;
      search?: string;
      paymentStatus?: string;
      page: number;
      pageSize: number;
      from?: Date;
      to?: Date;
    };
  }) {
    const { filters } = params;
    const where: Prisma.OrderWhereInput = {
      ...(params.isStaff ? {} : { customerId: params.userId }),
      ...(filters.status ? { status: filters.status as OrderStatus } : {}),
      ...(filters.orderType ? { orderType: filters.orderType as OrderDto["orderType"] } : {}),
      ...(filters.paymentStatus ? { paymentStatus: filters.paymentStatus as never } : {}),
      ...(filters.search
        ? {
            OR: [
              { orderNumber: { contains: filters.search, mode: "insensitive" } },
              { customer: { fullName: { contains: filters.search, mode: "insensitive" } } },
              { business: { legalName: { contains: filters.search, mode: "insensitive" } } },
            ],
          }
        : {}),
      ...(filters.from || filters.to
        ? { placedAt: { ...(filters.from ? { gte: filters.from } : {}), ...(filters.to ? { lte: filters.to } : {}) } }
        : {}),
    };

    const [rows, total] = await Promise.all([
      prisma.order.findMany({
        where,
        include: orderInclude,
        orderBy: { placedAt: "desc" },
        skip: (filters.page - 1) * filters.pageSize,
        take: filters.pageSize,
      }),
      prisma.order.count({ where }),
    ]);
    return { items: rows.map((row) => toOrderDto(row)), total };
  },

  async getById(id: string, viewer: { userId: string; isStaff: boolean }) {
    const order = await prisma.order.findUnique({ where: { id }, include: orderInclude });
    if (!order) throw AppError.notFound("Order");
    if (!viewer.isStaff && order.customerId !== viewer.userId) throw AppError.forbidden();
    const events = await prisma.trackingEvent.findMany({ where: { orderId: id }, orderBy: { occurredAt: "asc" } });
    return toOrderDto(
      order,
      events.map((e) => ({
        id: e.id,
        stage: e.stage as never,
        status: e.status,
        title: e.title,
        description: e.description,
        occurredAt: e.occurredAt.toISOString(),
        actorName: e.actorName,
      })),
    );
  },

  async updateStatus(orderId: string, nextStatus: OrderStatus, actorId: string, note?: string) {
    const order = await prisma.order.findUnique({ where: { id: orderId }, include: { shipments: true, payments: true } });
    if (!order) throw AppError.notFound("Order");
    try {
      assertOrderTransition(order.status, nextStatus);
    } catch (error) {
      throw AppError.unprocessable((error as Error).message);
    }

    await prisma.$transaction(async (tx) => {
      const data: Prisma.OrderUpdateInput = { status: nextStatus };
      if (nextStatus === "CONFIRMED") data.confirmedAt = new Date();
      if (nextStatus === "DELIVERED") data.deliveredAt = new Date();
      if (nextStatus === "CANCELLED") {
        data.cancelledAt = new Date();
        data.cancelReason = note ?? "Cancelled by operations";
        data.paymentStatus = order.paymentStatus === "CAPTURED" ? "REFUNDED" : "CANCELLED";
      }
      await tx.order.update({ where: { id: orderId }, data });

      if (["PLACED", "CONFIRMED", "PROCESSING", "PACKED", "READY_FOR_DISPATCH", "DISPATCHED", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"].includes(nextStatus)) {
        await tx.shipment.updateMany({ where: { orderId }, data: { status: nextStatus } });
      }
      if (nextStatus === "DISPATCHED") {
        await tx.shipment.updateMany({ where: { orderId }, data: { dispatchedAt: new Date() } });
      }
      if (nextStatus === "DELIVERED") {
        await tx.shipment.updateMany({ where: { orderId }, data: { deliveredAt: new Date() } });
        await tx.payment.updateMany({
          where: { orderId, status: { in: ["PENDING", "AUTHORIZED"] }, method: "COD" },
          data: { status: "CAPTURED", capturedAt: new Date() },
        });
        const capturedTotal = order.payments.reduce((sum, p) => sum + p.amountPaise, 0);
        await tx.order.update({
          where: { id: orderId },
          data: { paymentStatus: capturedTotal > 0 ? "CAPTURED" : order.paymentStatus },
        });
      }
      if (nextStatus === "CANCELLED") {
        // Release reservations for every shipment/order item.
        const shipmentItems = await tx.shipmentItem.findMany({
          where: { shipment: { orderId } },
          include: { shipment: true, orderItem: { select: { productId: true } } },
        });
        for (const item of shipmentItems) {
          if (!item.shipment.warehouseId) continue;
          const inv = await tx.inventory.findFirst({
            where: { warehouseId: item.shipment.warehouseId, productId: item.orderItem.productId },
          });
          if (inv) {
            await tx.inventory.update({ where: { id: inv.id }, data: { reservedQty: { decrement: Math.min(inv.reservedQty, item.quantity) } } });
            await tx.stockMovement.create({
              data: {
                inventoryId: inv.id,
                type: "RESERVATION_RELEASE",
                quantity: item.quantity,
                referenceType: "ORDER",
                referenceId: orderId,
                note: "Order cancelled",
                createdByUserId: actorId,
              },
            });
          }
        }
        if (order.paymentMethod === "CREDIT_ACCOUNT" && order.businessId) {
          await tx.businessCreditAccount.updateMany({
            where: { businessId: order.businessId },
            data: { usedPaise: { decrement: Math.min(order.totalPaise, order.totalPaise) } },
          });
        }
        await tx.order.update({ where: { id: orderId }, data: { paymentStatus: "CANCELLED" } });
      }

      await tx.orderStatusHistory.create({ data: { orderId, status: nextStatus, note: note ?? null, changedByUserId: actorId } });
    });

    if (nextStatus === "CONFIRMED") {
      await appendTrackingEvent({
        orderId,
        stage: "ORDER_CONFIRMED",
        status: nextStatus,
        description: "Your order has been confirmed and is being prepared.",
        actorUserId: actorId,
      });
      await import("../invoices/invoice.service")
        .then(({ invoiceService }) => invoiceService.ensureForOrder(orderId))
        .catch((error) => logger.warn({ err: error, orderId }, "invoice creation deferred"));
    }
    if (nextStatus === "DISPATCHED") {
      await appendTrackingEvent({ orderId, stage: "CARGO_PICKED_UP", status: nextStatus, description: "Your order has left the warehouse.", actorUserId: actorId });
    }
    if (nextStatus === "OUT_FOR_DELIVERY") {
      await appendTrackingEvent({ orderId, stage: "IN_TRANSIT", status: nextStatus, description: "Your order is out for delivery.", actorUserId: actorId });
    }
    if (nextStatus === "DELIVERED") {
      await appendTrackingEvent({ orderId, stage: "DELIVERED", status: nextStatus, description: "Delivered successfully.", actorUserId: actorId });
    }

    await notifyUser({
      userId: order.customerId,
      title: `Order ${nextStatus.replaceAll("_", " ").toLowerCase()}`,
      body: `Order ${order.orderNumber} is now ${nextStatus.replaceAll("_", " ").toLowerCase()}.`,
      type: "ORDER",
      data: { orderId },
      push: true,
    });

    await recordAudit({ action: "order.status", entityType: "Order", entityId: orderId, before: { status: order.status }, after: { status: nextStatus }, userId: actorId });
    return this.getById(orderId, { userId: actorId, isStaff: true });
  },

  async cancel(orderId: string, userId: string, isStaff: boolean, reason: string) {
    const order = await prisma.order.findUnique({ where: { id: orderId } });
    if (!order) throw AppError.notFound("Order");
    if (!isStaff && order.customerId !== userId) throw AppError.forbidden();
    if (!["PENDING_PAYMENT", "PLACED", "CONFIRMED", "PROCESSING"].includes(order.status)) {
      throw AppError.unprocessable("This order can no longer be cancelled. Please raise a return request.");
    }
    return this.updateStatus(orderId, "CANCELLED", userId, reason);
  },

  /** Links a delivery booking to the order's shipment once a partner is assigned. */
  async ensureDeliveryBooking(input: { orderId: string; partnerId: string; vehicleId: string; actorId: string }) {
    const order = await prisma.order.findUnique({ where: { id: input.orderId }, include: { shipments: true } });
    if (!order) throw AppError.notFound("Order");
    const shipment = order.shipments[0];
    if (!shipment) throw AppError.unprocessable("Order has no shipment to dispatch");

    const existing = await prisma.transportBooking.findFirst({ where: { orderId: order.id } });
    if (existing) return existing;

    const vehicle = await prisma.vehicle.findUnique({ where: { id: input.vehicleId }, include: { partner: true } });
    if (!vehicle || vehicle.partnerId !== input.partnerId) throw AppError.validation("Vehicle does not belong to this partner");
    const address = order.addressSnapshot as Record<string, unknown>;
    const warehouse = shipment.warehouseId
      ? await prisma.warehouse.findUnique({ where: { id: shipment.warehouseId } })
      : await prisma.warehouse.findFirst({ where: { isActive: true } });
    if (!warehouse) throw AppError.unprocessable("No warehouse configured for dispatch");

    const dropLat = typeof address.latitude === "number" ? address.latitude : warehouse.latitude ?? 12.9716;
    const dropLng = typeof address.longitude === "number" ? address.longitude : warehouse.longitude ?? 77.5946;

    return prisma.transportBooking.create({
      data: {
        bookingNumber: bookingNumber(),
        bookingType: "IMMEDIATE",
        status: "ASSIGNED",
        customerId: order.customerId,
        businessId: order.businessId,
        orderId: order.id,
        vehicleCategoryId: vehicle.categoryId,
        vehicleCount: 1,
        distanceKm: 0,
        paymentMethod: "COD",
        paymentStatus: "CAPTURED",
        notes: `Delivery for order ${order.orderNumber}`,
        assignedPartnerId: input.partnerId,
        vehicleId: input.vehicleId,
        totalPaise: order.deliveryFeePaise,
        partnerEarningPaise: Math.round(order.deliveryFeePaise * 0.88),
        platformCommissionPaise: Math.round(order.deliveryFeePaise * 0.12),
        pickupWindowStart: new Date(),
        stops: {
          create: [
            {
              sequence: 0,
              type: "PICKUP",
              contactName: warehouse.contactName ?? "Warehouse",
              contactPhone: warehouse.contactPhone ?? "0000000000",
              addressLine: warehouse.addressLine,
              city: warehouse.city,
              state: warehouse.state,
              pincode: warehouse.pincode,
              latitude: warehouse.latitude ?? 12.9716,
              longitude: warehouse.longitude ?? 77.5946,
            },
            {
              sequence: 1,
              type: "DROPOFF",
              contactName: String(address.contactName ?? "Customer"),
              contactPhone: String(address.contactPhone ?? order.customerId),
              addressLine: String(address.line1 ?? "Delivery address"),
              city: String(address.city ?? "Bengaluru"),
              state: String(address.state ?? "Karnataka"),
              pincode: String(address.pincode ?? "560001"),
              latitude: dropLat,
              longitude: dropLng,
            },
          ],
        },
        cargo: {
          create: {
            cargoCategory: "PACKAGED_FOOD",
            description: `Order ${order.orderNumber}`,
            weightKg: 5,
            quantity: 1,
          },
        },
        assignments: {
          create: {
            partnerId: input.partnerId,
            vehicleId: input.vehicleId,
            status: "ACCEPTED",
            assignedByUserId: input.actorId,
            acceptedAt: new Date(),
            respondedAt: new Date(),
          },
        },
      },
    });
  },
};
