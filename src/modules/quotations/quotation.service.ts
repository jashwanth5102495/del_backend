import { prisma } from "../../config/prisma";
import { AppError } from "../../common/errors";
import { quotationNumber } from "../../common/ids";
import { dispatchService } from "../dispatch/dispatch.service";
import { notifyUser } from "../notifications/notification.service";
import { recordAudit } from "../../middleware/audit";
import type { Prisma } from "@prisma/client";

export const quotationService = {
  async list(params: { userId: string; isStaff: boolean; status?: string; page: number; pageSize: number }) {
    const where: Prisma.TransportQuotationWhereInput = {
      ...(params.isStaff ? {} : { customerId: params.userId }),
      ...(params.status ? { status: params.status as never } : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.transportQuotation.findMany({
        where,
        include: {
          booking: { include: { stops: { orderBy: { sequence: "asc" } }, cargo: true, vehicleCategory: true } },
          customer: { select: { fullName: true, phone: true } },
          business: { select: { legalName: true } },
        },
        orderBy: { createdAt: "desc" },
        skip: (params.page - 1) * params.pageSize,
        take: params.pageSize,
      }),
      prisma.transportQuotation.count({ where }),
    ]);
    return {
      items: rows.map((row) => ({
        id: row.id,
        quotationNumber: row.quotationNumber,
        status: row.status,
        bookingId: row.bookingId,
        amountPaise: row.amountPaise,
        taxPaise: row.taxPaise,
        totalPaise: row.totalPaise,
        validUntil: row.validUntil.toISOString(),
        notes: row.notes,
        createdAt: row.createdAt.toISOString(),
        customer: row.customer?.fullName,
        business: row.business?.legalName,
        booking: row.booking
          ? {
              bookingNumber: row.booking.bookingNumber,
              distanceKm: row.booking.distanceKm,
              vehicleCategory: row.booking.vehicleCategory?.name,
              cargo: row.booking.cargo,
              stops: row.booking.stops,
            }
          : null,
      })),
      total,
    };
  },

  async request(userId: string, input: { bookingId?: string; orderId?: string; notes?: string; requestedPickupAt?: string | null }) {
    if (!input.bookingId) throw AppError.validation("A booking is required to request a quotation");
    const booking = await prisma.transportBooking.findUnique({ where: { id: input.bookingId }, include: { quotation: true } });
    if (!booking) throw AppError.notFound("Booking");
    if (booking.customerId !== userId) throw AppError.forbidden();
    if (booking.quotation) throw AppError.conflict("A quotation already exists for this booking");

    const quotation = await prisma.transportQuotation.create({
      data: {
        quotationNumber: quotationNumber(),
        status: "REQUESTED",
        customerId: userId,
        businessId: booking.businessId,
        bookingId: booking.id,
        amountPaise: 0,
        taxPaise: 0,
        totalPaise: 0,
        validUntil: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000),
        notes: input.notes ?? null,
        requestedPickupAt: input.requestedPickupAt ? new Date(input.requestedPickupAt) : null,
      },
    });
    await prisma.transportBooking.update({ where: { id: booking.id }, data: { quotationId: quotation.id, status: "AWAITING_QUOTATION" } });
    await recordAudit({ action: "quotation.requested", entityType: "TransportQuotation", entityId: quotation.id, userId });
    return quotation;
  },

  async respond(quotationId: string, actorId: string, input: { amountPaise: number; taxPaise: number; validUntil: string; notes?: string }) {
    const quotation = await prisma.transportQuotation.findUnique({ where: { id: quotationId } });
    if (!quotation) throw AppError.notFound("Quotation");
    if (!["REQUESTED", "SENT"].includes(quotation.status)) throw AppError.unprocessable("This quotation can no longer be changed");
    const updated = await prisma.$transaction(async (tx) => {
      const result = await tx.transportQuotation.update({
        where: { id: quotationId },
        data: {
          status: "SENT",
          amountPaise: input.amountPaise,
          taxPaise: input.taxPaise,
          totalPaise: input.amountPaise + input.taxPaise,
          validUntil: new Date(input.validUntil),
          notes: input.notes ?? quotation.notes,
          respondedByUserId: actorId,
          respondedAt: new Date(),
        },
      });
      if (quotation.bookingId) {
        await tx.transportBooking.update({
          where: { id: quotation.bookingId },
          data: {
            status: "QUOTED",
            totalPaise: input.amountPaise + input.taxPaise,
            taxPaise: input.taxPaise,
          },
        });
      }
      return result;
    });
    await notifyUser({
      userId: quotation.customerId,
      title: "Quotation ready",
      body: `Your quotation ${quotation.quotationNumber} is ready for review.`,
      type: "QUOTATION",
      data: { quotationId },
      push: true,
    });
    await recordAudit({ action: "quotation.responded", entityType: "TransportQuotation", entityId: quotationId, after: input, userId: actorId });
    return updated;
  },

  async accept(quotationId: string, userId: string) {
    const quotation = await prisma.transportQuotation.findUnique({ where: { id: quotationId } });
    if (!quotation) throw AppError.notFound("Quotation");
    if (quotation.customerId !== userId) throw AppError.forbidden();
    if (quotation.status !== "SENT") throw AppError.unprocessable("This quotation is not open for acceptance");
    if (quotation.validUntil < new Date()) throw AppError.unprocessable("This quotation has expired");
    if (!quotation.bookingId) throw AppError.unprocessable("Quotation is not linked to a booking");

    const updated = await prisma.$transaction(async (tx) => {
      const result = await tx.transportQuotation.update({ where: { id: quotationId }, data: { status: "ACCEPTED" } });
      await tx.transportBooking.update({
        where: { id: quotation.bookingId! },
        data: {
          status: "PENDING_ASSIGNMENT",
          totalPaise: quotation.totalPaise,
          baseFarePaise: quotation.amountPaise,
          taxPaise: quotation.taxPaise,
          platformCommissionPaise: 0,
          partnerEarningPaise: quotation.amountPaise,
        },
      });
      return result;
    });
    await recordAudit({ action: "quotation.accepted", entityType: "TransportQuotation", entityId: quotationId, userId });
    await dispatchService.offerToNextPartner(quotation.bookingId).catch(() => undefined);
    return updated;
  },

  async reject(quotationId: string, userId: string) {
    const quotation = await prisma.transportQuotation.findUnique({ where: { id: quotationId } });
    if (!quotation) throw AppError.notFound("Quotation");
    if (quotation.customerId !== userId) throw AppError.forbidden();
    const updated = await prisma.transportQuotation.update({ where: { id: quotationId }, data: { status: "REJECTED" } });
    if (quotation.bookingId) {
      await prisma.transportBooking.update({ where: { id: quotation.bookingId }, data: { status: "CANCELLED", cancelReason: "Quotation rejected", cancelledAt: new Date() } });
    }
    return updated;
  },
};
