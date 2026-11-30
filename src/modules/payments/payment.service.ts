import { prisma } from "../../config/prisma";
import { AppError } from "../../common/errors";
import { env } from "../../config/env";
import { logger } from "../../config/logger";
import { paymentNumber } from "../../common/ids";
import { createPaymentOrder, fetchPayment, verifyCheckoutSignature, verifyWebhookSignature } from "../../integrations/razorpay";
import { notifyUser } from "../notifications/notification.service";
import { recordAudit } from "../../middleware/audit";
import type { Prisma } from "@prisma/client";

async function resolveTarget(input: { orderId?: string; bookingId?: string }) {
  if (input.orderId) {
    const order = await prisma.order.findUnique({ where: { id: input.orderId } });
    if (!order) throw AppError.notFound("Order");
    if (order.status === "CANCELLED") throw AppError.unprocessable("This order was cancelled");
    if (order.paymentStatus === "CAPTURED") throw AppError.conflict("This order is already paid");
    return {
      kind: "ORDER" as const,
      id: order.id,
      customerId: order.customerId,
      amountPaise: order.totalPaise,
      description: `Order ${order.orderNumber}`,
    };
  }
  if (input.bookingId) {
    const booking = await prisma.transportBooking.findUnique({ where: { id: input.bookingId } });
    if (!booking) throw AppError.notFound("Booking");
    if (booking.status === "CANCELLED") throw AppError.unprocessable("This booking was cancelled");
    if (booking.paymentStatus === "CAPTURED") throw AppError.conflict("This booking is already paid");
    return {
      kind: "BOOKING" as const,
      id: booking.id,
      customerId: booking.customerId,
      amountPaise: booking.totalPaise,
      description: `Booking ${booking.bookingNumber}`,
    };
  }
  throw AppError.validation("Provide an orderId or bookingId");
}

export const paymentService = {
  async createOnlinePayment(userId: string, input: { orderId?: string; bookingId?: string }) {
    const target = await resolveTarget(input);
    if (target.customerId !== userId) throw AppError.forbidden();

    const razorpayOrder = await createPaymentOrder({
      amountPaise: target.amountPaise,
      receipt: target.id.slice(0, 40),
      notes: { kind: target.kind, id: target.id },
    });

    const payment = await prisma.payment.create({
      data: {
        paymentNumber: paymentNumber(),
        orderId: target.kind === "ORDER" ? target.id : null,
        bookingId: target.kind === "BOOKING" ? target.id : null,
        customerId: userId,
        method: "RAZORPAY",
        status: "PENDING",
        amountPaise: target.amountPaise,
        provider: "razorpay",
        providerOrderId: razorpayOrder.id,
      },
    });

    return {
      paymentId: payment.id,
      razorpayOrderId: razorpayOrder.id,
      amountPaise: target.amountPaise,
      currency: "INR",
      keyId: env.RAZORPAY_KEY_ID,
      description: target.description,
    };
  },

  async verifyCheckout(userId: string, input: { paymentId: string; razorpayPaymentId: string; signature: string }) {
    const payment = await prisma.payment.findUnique({ where: { id: input.paymentId } });
    if (!payment) throw AppError.notFound("Payment");
    if (payment.customerId !== userId) throw AppError.forbidden();
    if (payment.status === "CAPTURED") return { status: "CAPTURED" as const };

    const valid = verifyCheckoutSignature({
      orderId: payment.providerOrderId ?? "",
      paymentId: input.razorpayPaymentId,
      signature: input.signature,
    });
    if (!valid) {
      await prisma.payment.update({ where: { id: payment.id }, data: { status: "FAILED", failureReason: "Signature verification failed" } });
      throw AppError.badRequest("Payment signature verification failed");
    }

    await this.capture(payment.id, input.razorpayPaymentId);
    return { status: "CAPTURED" as const };
  },

  async capture(paymentId: string, providerPaymentId?: string) {
    const payment = await prisma.payment.findUnique({ where: { id: paymentId } });
    if (!payment) throw AppError.notFound("Payment");
    if (payment.status === "CAPTURED") return payment;

    const updated = await prisma.$transaction(async (tx) => {
      const recorded = await tx.payment.update({
        where: { id: paymentId },
        data: { status: "CAPTURED", capturedAt: new Date(), ...(providerPaymentId ? { providerPaymentId } : {}) },
      });
      if (payment.orderId) {
        await tx.order.update({
          where: { id: payment.orderId },
          data: { paymentStatus: "CAPTURED", status: "PLACED" },
        });
        await tx.orderStatusHistory.create({
          data: { orderId: payment.orderId, status: "PLACED", note: "Online payment captured" },
        });
      }
      if (payment.bookingId) {
        await tx.transportBooking.update({ where: { id: payment.bookingId }, data: { paymentStatus: "CAPTURED" } });
      }
      return recorded;
    });

    if (payment.orderId) {
      await import("../invoices/invoice.service")
        .then(({ invoiceService }) => invoiceService.ensureForOrder(payment.orderId!))
        .catch((error) => logger.warn({ err: error }, "invoice after payment failed"));
    }
    if (payment.bookingId) {
      await import("../invoices/invoice.service")
        .then(({ invoiceService }) => invoiceService.ensureForBooking(payment.bookingId!))
        .catch(() => undefined);
    }
    await notifyUser({
      userId: payment.customerId,
      title: "Payment received",
      body: `We received ₹${(payment.amountPaise / 100).toFixed(2)}. Your invoice is available in the app.`,
      type: "PAYMENT",
      data: payment.orderId ? { orderId: payment.orderId } : { bookingId: payment.bookingId },
      push: true,
    });
    return updated;
  },

  /** Razorpay webhook: signature verified against the raw request body. */
  async handleWebhook(rawBody: Buffer, signature: string | undefined) {
    if (!signature) throw AppError.badRequest("Missing webhook signature");
    if (!verifyWebhookSignature(rawBody, signature)) throw AppError.forbidden("Invalid webhook signature");

    const event = JSON.parse(rawBody.toString("utf8")) as {
      event: string;
      payload?: { payment?: { entity?: { id: string; order_id: string; status: string; amount: number } } };
    };
    const entity = event.payload?.payment?.entity;
    if (!entity) return { received: true, ignored: true };

    const payment = await prisma.payment.findFirst({
      where: { OR: [{ providerOrderId: entity.order_id }, { providerPaymentId: entity.id }] },
    });
    if (!payment) {
      logger.warn({ providerOrderId: entity.order_id }, "webhook for unknown payment");
      return { received: true, ignored: true };
    }

    if (["payment.captured", "order.paid"].includes(event.event)) {
      await this.capture(payment.id, entity.id);
    } else if (event.event === "payment.failed") {
      await prisma.payment.update({ where: { id: payment.id }, data: { status: "FAILED" } });
    }
    await recordAudit({ action: "payment.webhook", entityType: "Payment", entityId: payment.id, after: { event: event.event } });
    return { received: true };
  },

  async markCodCollected(actorId: string, input: { orderId?: string; bookingId?: string }) {
    const target = await resolveTarget(input);
    const existing = await prisma.payment.findFirst({
      where: {
        ...(target.kind === "ORDER" ? { orderId: target.id } : { bookingId: target.id }),
        method: "COD",
      },
    });
    if (existing) return this.capture(existing.id);
    const created = await prisma.payment.create({
      data: {
        paymentNumber: paymentNumber(),
        orderId: target.kind === "ORDER" ? target.id : null,
        bookingId: target.kind === "BOOKING" ? target.id : null,
        customerId: target.customerId,
        method: "COD",
        status: "PENDING",
        amountPaise: target.amountPaise,
      },
    });
    await recordAudit({ action: "payment.cod_collected", entityType: "Payment", entityId: created.id, userId: actorId });
    return this.capture(created.id);
  },

  async list(params: { userId: string; isStaff: boolean; page: number; pageSize: number; status?: string; method?: string; search?: string }) {
    const where: Prisma.PaymentWhereInput = {
      ...(params.isStaff ? {} : { customerId: params.userId }),
      ...(params.status ? { status: params.status as never } : {}),
      ...(params.method ? { method: params.method as never } : {}),
      ...(params.search
        ? {
            OR: [
              { paymentNumber: { contains: params.search, mode: "insensitive" } },
              { providerPaymentId: { contains: params.search } },
              { customer: { fullName: { contains: params.search, mode: "insensitive" } } },
            ],
          }
        : {}),
    };
    const [items, total] = await Promise.all([
      prisma.payment.findMany({
        where,
        include: {
          customer: { select: { id: true, fullName: true, phone: true } },
          order: { select: { orderNumber: true } },
          booking: { select: { bookingNumber: true } },
          refunds: true,
        },
        orderBy: { createdAt: "desc" },
        skip: (params.page - 1) * params.pageSize,
        take: params.pageSize,
      }),
      prisma.payment.count({ where }),
    ]);
    return { items, total };
  },

  async get(id: string, userId: string, isStaff: boolean) {
    const payment = await prisma.payment.findUnique({
      where: { id },
      include: { order: { select: { orderNumber: true } }, booking: { select: { bookingNumber: true } }, refunds: true },
    });
    if (!payment) throw AppError.notFound("Payment");
    if (!isStaff && payment.customerId !== userId) throw AppError.forbidden();
    return payment;
  },

  async reconcile(paymentId: string, actorId: string) {
    const payment = await prisma.payment.findUnique({ where: { id: paymentId } });
    if (!payment) throw AppError.notFound("Payment");
    if (payment.method !== "RAZORPAY" || !payment.providerPaymentId) {
      throw AppError.validation("Only online payments can be reconciled with the provider");
    }
    const provider = await fetchPayment(payment.providerPaymentId);
    if (provider.status === "captured" || provider.status === "authorized") {
      await this.capture(payment.id, provider.id);
    }
    await recordAudit({ action: "payment.reconcile", entityType: "Payment", entityId: payment.id, after: { providerStatus: provider.status }, userId: actorId });
    return { providerStatus: provider.status };
  },
};
