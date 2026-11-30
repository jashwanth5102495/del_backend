import { prisma } from "../../config/prisma";
import { AppError } from "../../common/errors";
import { refundNumber } from "../../common/ids";
import { logger } from "../../config/logger";
import { refundPayment } from "../../integrations/razorpay";
import { notifyUser } from "../notifications/notification.service";
import { recordAudit } from "../../middleware/audit";

export const refundService = {
  async create(actorId: string, input: { paymentId: string; amountPaise: number; reason: string }) {
    const payment = await prisma.payment.findUnique({ where: { id: input.paymentId }, include: { refunds: true, order: true } });
    if (!payment) throw AppError.notFound("Payment");
    if (payment.status !== "CAPTURED" && payment.status !== "PARTIALLY_REFUNDED") {
      throw AppError.unprocessable("Only captured payments can be refunded");
    }
    const alreadyRefunded = payment.refunds.reduce((sum, r) => sum + r.amountPaise, 0);
    const refundable = payment.amountPaise - alreadyRefunded;
    if (input.amountPaise > refundable) throw AppError.unprocessable(`Only ₹${(refundable / 100).toFixed(2)} remains refundable`);

    let providerRefundId: string | null = null;
    if (payment.method === "RAZORPAY" && payment.providerPaymentId) {
      const providerRefund = await refundPayment(payment.providerPaymentId, input.amountPaise, { reason: input.reason });
      providerRefundId = providerRefund.id;
    }

    const refund = await prisma.$transaction(async (tx) => {
      const created = await tx.refund.create({
        data: {
          refundNumber: refundNumber(),
          paymentId: payment.id,
          amountPaise: input.amountPaise,
          reason: input.reason,
          status: providerRefundId ? "PROCESSED" : "PENDING",
          providerRefundId,
          processedByUserId: actorId,
          processedAt: providerRefundId ? new Date() : null,
        },
      });
      const refundedTotal = alreadyRefunded + input.amountPaise;
      await tx.payment.update({
        where: { id: payment.id },
        data: {
          refundedPaise: refundedTotal,
          status: refundedTotal >= payment.amountPaise ? "REFUNDED" : "PARTIALLY_REFUNDED",
        },
      });
      if (payment.orderId) {
        await tx.order.update({
          where: { id: payment.orderId },
          data: {
            paymentStatus: refundedTotal >= payment.amountPaise ? "REFUNDED" : "PARTIALLY_REFUNDED",
            ...(refundedTotal >= payment.amountPaise ? { status: "REFUNDED" } : {}),
          },
        });
      }
      if (payment.bookingId) {
        await tx.transportBooking.update({ where: { id: payment.bookingId }, data: { paymentStatus: "REFUNDED" } });
      }
      return created;
    });

    await notifyUser({
      userId: payment.customerId,
      title: "Refund processed",
      body: `A refund of ₹${(input.amountPaise / 100).toFixed(2)} was initiated for ${payment.paymentNumber}.`,
      type: "PAYMENT",
      data: { refundId: refund.id },
      push: true,
    });
    await recordAudit({ action: "refund.created", entityType: "Refund", entityId: refund.id, after: { paymentId: payment.id, amountPaise: input.amountPaise }, userId: actorId });
    if (!providerRefundId) logger.info({ refundId: refund.id }, "manual refund recorded - settle through the banking channel");
    return refund;
  },

  async list(params: { page: number; pageSize: number; status?: string }) {
    const where = params.status ? { status: params.status } : {};
    const [items, total] = await Promise.all([
      prisma.refund.findMany({
        where,
        include: { payment: { include: { customer: { select: { fullName: true } }, order: { select: { orderNumber: true } } } } },
        orderBy: { createdAt: "desc" },
        skip: (params.page - 1) * params.pageSize,
        take: params.pageSize,
      }),
      prisma.refund.count({ where }),
    ]);
    return { items, total };
  },
};
