import { prisma } from "../../config/prisma";
import { AppError } from "../../common/errors";
import { bookingNumber, quotationNumber } from "../../common/ids";
import { pricingService } from "../pricing/pricing.service";
import { trackingService } from "../tracking/tracking.service";
import { appendTrackingEvent, appendStageOnce } from "../tracking/timeline.service";
import { notifyUser } from "../notifications/notification.service";
import { recordAudit } from "../../middleware/audit";
import { broadcastBookingEvent, EVENTS, emitToPartner } from "../../sockets/emitter";
import { generateOperationalOtp, sealOperationalOtp, verifyOperationalOtp } from "../../utils/otp";
import { bookingInclude, toBookingDto, type BookingRecord } from "./booking.mapper";
import type { BookingDto, BookingStatus, TrackingEventDto } from "@flp/shared-types";
import type { Prisma } from "@prisma/client";
import { dispatchService } from "../dispatch/dispatch.service";

const TRANSITIONS: Record<string, BookingStatus[]> = {
  DRAFT: ["PENDING_ASSIGNMENT", "AWAITING_QUOTATION", "CANCELLED"],
  AWAITING_QUOTATION: ["QUOTED", "CANCELLED", "EXPIRED"],
  QUOTED: ["PENDING_ASSIGNMENT", "CANCELLED", "EXPIRED"],
  PENDING_ASSIGNMENT: ["SEARCHING_PARTNER", "ASSIGNED", "CANCELLED", "EXPIRED"],
  SEARCHING_PARTNER: ["ASSIGNED", "CANCELLED", "EXPIRED"],
  ASSIGNED: ["PARTNER_ACCEPTED", "PENDING_ASSIGNMENT", "SEARCHING_PARTNER", "CANCELLED"],
  PARTNER_ACCEPTED: ["EN_ROUTE_PICKUP", "CANCELLED"],
  EN_ROUTE_PICKUP: ["AT_PICKUP", "CANCELLED"],
  AT_PICKUP: ["LOADED", "CANCELLED"],
  LOADED: ["IN_TRANSIT"],
  IN_TRANSIT: ["NEARING_DESTINATION", "DELIVERED"],
  NEARING_DESTINATION: ["DELIVERED"],
  DELIVERED: ["COMPLETED"],
  COMPLETED: [],
  CANCELLED: [],
  EXPIRED: [],
  REJECTED_BY_PARTNER: ["PENDING_ASSIGNMENT", "CANCELLED"],
};

const STAGE_BY_STATUS: Partial<Record<BookingStatus, TrackingEventDto["stage"]>> = {
  PARTNER_ACCEPTED: "PARTNER_ASSIGNED",
  ASSIGNED: "PARTNER_ASSIGNED",
  AT_PICKUP: "DRIVER_REACHED_PICKUP",
  LOADED: "CARGO_PICKED_UP",
  IN_TRANSIT: "IN_TRANSIT",
  NEARING_DESTINATION: "NEARING_DESTINATION",
  DELIVERED: "DELIVERED",
  COMPLETED: "DELIVERED",
};

const STATUS_MESSAGES: Partial<Record<BookingStatus, string>> = {
  EN_ROUTE_PICKUP: "Your driver is on the way to the pickup location.",
  AT_PICKUP: "Your driver has reached the pickup location.",
  LOADED: "Cargo has been loaded and verified.",
  IN_TRANSIT: "Your shipment is in transit.",
  NEARING_DESTINATION: "Your shipment is nearing the destination.",
  DELIVERED: "Your shipment has been delivered.",
  COMPLETED: "This trip is complete.",
};

async function eventsFor(bookingId: string): Promise<TrackingEventDto[]> {
  const rows = await prisma.trackingEvent.findMany({ where: { bookingId }, orderBy: { occurredAt: "asc" } });
  return rows.map((e) => ({
    id: e.id,
    stage: e.stage as TrackingEventDto["stage"],
    status: e.status,
    title: e.title,
    description: e.description,
    occurredAt: e.occurredAt.toISOString(),
    actorName: e.actorName,
  }));
}

export const bookingService = {
  async estimate(input: { vehicleCategoryId: string; stops: { latitude: number; longitude: number }[]; weightKg: number; vehicleCount?: number; waitingHours?: number; requiresRefrigeration?: boolean }) {
    return pricingService.quoteFreight(input);
  },

  async create(
    customerId: string,
    accountType: string,
    input: {
      bookingType: "IMMEDIATE" | "SCHEDULED" | "QUOTATION";
      vehicleCategoryId: string;
      vehicleCount: number;
      stops: Array<{
        sequence: number;
        type: "PICKUP" | "STOP" | "DROPOFF";
        contactName: string;
        contactPhone: string;
        addressLine: string;
        city: string;
        state: string;
        pincode: string;
        latitude: number;
        longitude: number;
        scheduledAt?: string | null;
        notes?: string | null;
      }>;
      cargo: {
        cargoCategory: string;
        description: string;
        weightKg: number;
        quantity: number;
        packages?: number | null;
        lengthCm?: number | null;
        widthCm?: number | null;
        heightCm?: number | null;
        isFragile?: boolean;
        requiresRefrigeration?: boolean;
        specialInstructions?: string | null;
      };
      scheduledAt?: string | null;
      pickupWindowStart?: string | null;
      pickupWindowEnd?: string | null;
      paymentMethod: "COD" | "RAZORPAY" | "BANK_TRANSFER" | "CREDIT_ACCOUNT";
      notes?: string | null;
      idempotencyKey?: string;
    },
  ): Promise<BookingDto> {
    if (input.idempotencyKey) {
      const existing = await prisma.transportBooking.findFirst({ where: { customerId, idempotencyKey: input.idempotencyKey } });
      if (existing) return this.getById(existing.id, { userId: customerId, isStaff: false });
    }

    const category = await prisma.vehicleCategory.findUnique({ where: { id: input.vehicleCategoryId } });
    if (!category || !category.isActive) throw AppError.notFound("Truck category");

    const totalCapacity = category.capacityKg * input.vehicleCount;
    if (input.cargo.weightKg > totalCapacity) {
      throw AppError.unprocessable(
        `Cargo weight (${input.cargo.weightKg} kg) exceeds the ${totalCapacity} kg capacity of ${input.vehicleCount} ${category.name}${input.vehicleCount > 1 ? "s" : ""}. Add more vehicles or choose a larger category.`,
      );
    }

    const business =
      accountType === "INDIVIDUAL"
        ? null
        : await prisma.business.findFirst({ where: { ownerUserId: customerId } });

    const quote = await pricingService.quoteFreight({
      vehicleCategoryId: input.vehicleCategoryId,
      stops: input.stops,
      weightKg: input.cargo.weightKg,
      vehicleCount: input.vehicleCount,
      requiresRefrigeration: input.cargo.requiresRefrigeration,
    });

    const pickupOtp = generateOperationalOtp();
    const deliveryOtp = generateOperationalOtp();
    const sortedStops = [...input.stops]
      .sort((a, b) => a.sequence - b.sequence)
      .map((stop, index) => ({ ...stop, sequence: index }));
    const pickupStop = sortedStops.find((s) => s.type === "PICKUP");
    const dropStop = [...sortedStops].reverse().find((s) => s.type === "DROPOFF");
    if (!pickupStop || !dropStop) throw AppError.validation("A pickup and a drop-off stop are required");

    const status: BookingStatus = input.bookingType === "QUOTATION" ? "AWAITING_QUOTATION" : "PENDING_ASSIGNMENT";

    const booking = await prisma.$transaction(async (tx) => {
      const created = await tx.transportBooking.create({
        data: {
          bookingNumber: bookingNumber(),
          bookingType: input.bookingType,
          status,
          customerId,
          businessId: business?.id ?? null,
          vehicleCategoryId: input.vehicleCategoryId,
          vehicleCount: input.vehicleCount,
          distanceKm: quote.distanceKm,
          estimatedDurationMinutes: quote.durationMinutes,
          baseFarePaise: quote.baseFarePaise,
          distanceFarePaise: quote.distanceFarePaise,
          weightFarePaise: quote.weightFarePaise,
          loadingChargePaise: quote.loadingChargePaise,
          waitingChargePaise: quote.waitingChargePaise,
          platformFeePaise: quote.platformFeePaise,
          taxPaise: quote.taxPaise,
          totalPaise: quote.totalPaise,
          platformCommissionPaise: quote.platformCommissionPaise,
          partnerEarningPaise: quote.partnerEarningPaise,
          paymentMethod: input.paymentMethod,
          scheduledAt: input.scheduledAt ? new Date(input.scheduledAt) : null,
          pickupWindowStart: input.pickupWindowStart ? new Date(input.pickupWindowStart) : null,
          pickupWindowEnd: input.pickupWindowEnd ? new Date(input.pickupWindowEnd) : null,
          notes: input.notes ?? null,
          idempotencyKey: input.idempotencyKey ?? null,
          cargo: {
            create: {
              cargoCategory: input.cargo.cargoCategory,
              description: input.cargo.description,
              weightKg: input.cargo.weightKg,
              quantity: input.cargo.quantity,
              packages: input.cargo.packages ?? null,
              lengthCm: input.cargo.lengthCm ?? null,
              widthCm: input.cargo.widthCm ?? null,
              heightCm: input.cargo.heightCm ?? null,
              isFragile: input.cargo.isFragile ?? false,
              requiresRefrigeration: input.cargo.requiresRefrigeration ?? false,
              specialInstructions: input.cargo.specialInstructions ?? null,
            },
          },
          stops: {
            create: sortedStops.map((stop) => ({
              sequence: stop.sequence,
              type: stop.type,
              contactName: stop.contactName,
              contactPhone: stop.contactPhone,
              addressLine: stop.addressLine,
              city: stop.city,
              state: stop.state,
              pincode: stop.pincode,
              latitude: stop.latitude,
              longitude: stop.longitude,
              scheduledAt: stop.scheduledAt ? new Date(stop.scheduledAt) : null,
              notes: stop.notes ?? null,
              ...(stop.type === "PICKUP" ? { otpHash: sealOperationalOtp(pickupOtp) } : {}),
              ...(stop.type === "DROPOFF" ? { otpHash: sealOperationalOtp(deliveryOtp) } : {}),
            })),
          },
        },
      });

      if (input.bookingType === "QUOTATION") {
        await tx.transportQuotation.create({
          data: {
            quotationNumber: quotationNumber(),
            status: "REQUESTED",
            customerId,
            businessId: business?.id ?? null,
            bookingId: created.id,
            amountPaise: quote.subtotalPaise,
            taxPaise: quote.taxPaise,
            totalPaise: quote.totalPaise,
            validUntil: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000),
            notes: input.notes ?? null,
          },
        });
      }

      return created;
    });

    await appendTrackingEvent({
      bookingId: booking.id,
      stage: "BOOKING_CREATED",
      status,
      description: `Booking ${booking.bookingNumber} created for ${quote.distanceKm} km.`,
      actorUserId: customerId,
    });

    await notifyUser({
      userId: customerId,
      title: "Booking created",
      body: `Booking ${booking.bookingNumber} has been created. We are finding a partner for you.`,
      type: "BOOKING",
      data: { bookingId: booking.id },
      push: true,
    });

    broadcastBookingEvent({ id: booking.id, customerId }, EVENTS.BOOKING_CREATED, {
      bookingId: booking.id,
      bookingNumber: booking.bookingNumber,
      status,
    });

    if (input.bookingType !== "QUOTATION") {
      dispatchService.offerToNextPartner(booking.id).catch(() => undefined);
    }

    await recordAudit({ action: "booking.created", entityType: "TransportBooking", entityId: booking.id, after: { totalPaise: quote.totalPaise, status }, userId: customerId });
    // OTPs are only returned once, at creation, to the booking owner.
    return { ...(await this.getById(booking.id, { userId: customerId, isStaff: false })), ...({ pickupOtp, deliveryOtp } as object) };
  },

  async list(params: {
    userId?: string;
    isStaff: boolean;
    isPartner?: boolean;
    partnerId?: string | null;
    filters: { status?: string; bookingType?: string; search?: string; page: number; pageSize: number; from?: Date; to?: Date };
  }) {
    const { filters } = params;
    const where: Prisma.TransportBookingWhereInput = {
      ...(params.isStaff
        ? {}
        : params.isPartner
          ? { assignments: { some: { partnerId: params.partnerId ?? undefined, status: { in: ["PENDING", "ACCEPTED"] } } } }
          : { customerId: params.userId }),
      ...(filters.status ? { status: filters.status as BookingStatus } : {}),
      ...(filters.bookingType ? { bookingType: filters.bookingType as never } : {}),
      ...(filters.from || filters.to
        ? { createdAt: { ...(filters.from ? { gte: filters.from } : {}), ...(filters.to ? { lte: filters.to } : {}) } }
        : {}),
      ...(filters.search
        ? {
            OR: [
              { bookingNumber: { contains: filters.search, mode: "insensitive" } },
              { customer: { fullName: { contains: filters.search, mode: "insensitive" } } },
              { business: { legalName: { contains: filters.search, mode: "insensitive" } } },
            ],
          }
        : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.transportBooking.findMany({
        where,
        include: bookingInclude,
        orderBy: { createdAt: "desc" },
        skip: (filters.page - 1) * filters.pageSize,
        take: filters.pageSize,
      }),
      prisma.transportBooking.count({ where }),
    ]);
    return { items: rows.map((row) => toBookingDto(row)), total };
  },

  async getById(id: string, viewer: { userId: string; isStaff: boolean; partnerId?: string | null }): Promise<BookingDto> {
    const booking = await prisma.transportBooking.findUnique({ where: { id }, include: bookingInclude });
    if (!booking) throw AppError.notFound("Booking");
    const isOwner = booking.customerId === viewer.userId;
    const isAssignedPartner = !!viewer.partnerId && booking.assignments.some((a) => a.partnerId === viewer.partnerId);
    if (!viewer.isStaff && !isOwner && !isAssignedPartner) throw AppError.forbidden();
    return toBookingDto(booking, await eventsFor(id));
  },

  async updateStatus(
    bookingId: string,
    next: BookingStatus,
    actor: { userId: string; isStaff: boolean; partnerId?: string | null; actorName?: string },
    options: { otp?: string; note?: string; proofOfDelivery?: { receiverName: string; photoUrl?: string; notes?: string; latitude?: number; longitude?: number } } = {},
  ) {
    const booking = await prisma.transportBooking.findUnique({
      where: { id: bookingId },
      include: { stops: { orderBy: { sequence: "asc" } }, trip: true, assignments: { where: { status: "ACCEPTED" } } },
    });
    if (!booking) throw AppError.notFound("Booking");

    const allowed = TRANSITIONS[booking.status] ?? [];
    if (!allowed.includes(next)) {
      throw AppError.unprocessable(
        `Cannot move booking from ${booking.status.replaceAll("_", " ").toLowerCase()} to ${next.replaceAll("_", " ").toLowerCase()}`,
      );
    }

    const assignment = booking.assignments[0];
    const isAssignedDriver = !!actor.partnerId && assignment?.partnerId === actor.partnerId;
    const isOwner = booking.customerId === actor.userId;
    if (!actor.isStaff && !isAssignedDriver) {
      // Customers may only cancel their own booking before pickup.
      if (!(isOwner && next === "CANCELLED")) throw AppError.forbidden();
    }

    // Pickup and delivery OTP verification.
    if (next === "LOADED" || next === "DELIVERED") {
      const stopType = next === "LOADED" ? "PICKUP" : "DROPOFF";
      const stop = next === "LOADED" ? booking.stops.find((s) => s.type === "PICKUP") : [...booking.stops].reverse().find((s) => s.type === "DROPOFF");
      if (stop?.otpHash) {
        if (!options.otp) throw AppError.unprocessable(`The ${stopType === "PICKUP" ? "pickup" : "delivery"} OTP is required`);
        if (!verifyOperationalOtp(options.otp, stop.otpHash)) throw AppError.badRequest("Incorrect OTP. Please ask the customer for the current code.");
        await prisma.bookingStop.update({ where: { id: stop.id }, data: { otpVerifiedAt: new Date(), completedAt: new Date() } });
      }
    }

    const data: Prisma.TransportBookingUpdateInput = { status: next };
    if (next === "DELIVERED") data.completedAt = new Date();
    if (next === "COMPLETED") data.completedAt = new Date();
    if (next === "CANCELLED") {
      data.cancelledAt = new Date();
      data.cancelReason = options.note ?? "Cancelled";
    }

    await prisma.$transaction(async (tx) => {
      await tx.transportBooking.update({ where: { id: bookingId }, data });

      if (booking.trip) {
        if (next === "EN_ROUTE_PICKUP") {
          await tx.trip.update({ where: { id: booking.trip.id }, data: { status: "STARTED", startedAt: new Date() } });
        }
        if (next === "DELIVERED" || next === "COMPLETED") {
          await tx.trip.update({ where: { id: booking.trip.id }, data: { status: "COMPLETED", completedAt: new Date() } });
        }
        if (next === "CANCELLED") {
          await tx.trip.update({ where: { id: booking.trip.id }, data: { status: "CANCELLED" } });
        }
        await tx.tripStatusHistory.create({
          data: {
            tripId: booking.trip.id,
            status: next === "EN_ROUTE_PICKUP" ? "STARTED" : next === "DELIVERED" || next === "COMPLETED" ? "COMPLETED" : next === "CANCELLED" ? "CANCELLED" : "STARTED",
            note: `${booking.status} -> ${next}`,
            createdByUserId: actor.userId,
          },
        });
      }

      if (next === "DELIVERED" && options.proofOfDelivery && booking.trip) {
        await tx.proofOfDelivery.upsert({
          where: { tripId: booking.trip.id },
          create: {
            tripId: booking.trip.id,
            receiverName: options.proofOfDelivery.receiverName,
            photoUrl: options.proofOfDelivery.photoUrl ?? null,
            notes: options.proofOfDelivery.notes ?? null,
            latitude: options.proofOfDelivery.latitude ?? null,
            longitude: options.proofOfDelivery.longitude ?? null,
            otpVerified: true,
          },
          update: {
            receiverName: options.proofOfDelivery.receiverName,
            photoUrl: options.proofOfDelivery.photoUrl ?? null,
            notes: options.proofOfDelivery.notes ?? null,
            otpVerified: true,
          },
        });
      }
    });

    const stage = STAGE_BY_STATUS[next];
    if (stage) {
      await appendStageOnce({
        bookingId,
        stage,
        status: next,
        description: STATUS_MESSAGES[next] ?? null,
        actorUserId: actor.userId,
        actorName: actor.actorName ?? null,
      });
    }

    if (next === "DELIVERED") await this.settle(bookingId);

    const event =
      next === "IN_TRANSIT"
        ? EVENTS.DELIVERY_STARTED
        : next === "DELIVERED"
          ? EVENTS.DELIVERY_COMPLETED
          : next === "LOADED"
            ? EVENTS.PICKUP_CONFIRMED
            : next === "CANCELLED"
              ? EVENTS.BOOKING_CANCELLED
              : EVENTS.TRIP_STARTED;

    broadcastBookingEvent(
      { id: bookingId, customerId: booking.customerId, assignedPartnerId: assignment?.partnerId ?? booking.assignedPartnerId },
      event,
      { bookingId, status: next, at: new Date().toISOString() },
    );
    emitToPartner(assignment?.partnerId ?? "", event, { bookingId, status: next });

    await notifyUser({
      userId: booking.customerId,
      title: `Booking ${next.replaceAll("_", " ").toLowerCase()}`,
      body: STATUS_MESSAGES[next] ?? `Booking ${booking.bookingNumber} is now ${next.replaceAll("_", " ").toLowerCase()}.`,
      type: "BOOKING",
      data: { bookingId },
      push: true,
    });

    await recordAudit({
      action: "booking.status",
      entityType: "TransportBooking",
      entityId: bookingId,
      before: { status: booking.status },
      after: { status: next },
      userId: actor.userId,
    });

    return this.getById(bookingId, { userId: actor.userId, isStaff: true });
  },

  /** Commission + wallet settlement, invoice and shipment-status sync. */
  async settle(bookingId: string) {
    const booking = await prisma.transportBooking.findUnique({
      where: { id: bookingId },
      include: { trip: true, assignments: { where: { status: "ACCEPTED" }, take: 1 }, order: true },
    });
    if (!booking) return;
    const partnerId = booking.assignments[0]?.partnerId ?? null;

    await prisma.$transaction(async (tx) => {
      if (partnerId) {
        await tx.commission.create({
          data: {
            bookingId,
            orderId: booking.orderId,
            partnerId,
            grossPaise: booking.totalPaise,
            commissionPercent: booking.totalPaise > 0 ? Math.round((booking.platformCommissionPaise / booking.totalPaise) * 1000) / 10 : 0,
            commissionPaise: booking.platformCommissionPaise,
            partnerEarningPaise: booking.partnerEarningPaise,
            status: "SETTLED",
            settledAt: new Date(),
          },
        });

        const wallet = await tx.partnerWallet.upsert({
          where: { partnerId },
          create: { partnerId, balancePaise: booking.partnerEarningPaise, lifetimePaidPaise: 0 },
          update: { balancePaise: { increment: booking.partnerEarningPaise } },
        });
        await tx.partnerWalletTransaction.create({
          data: {
            walletId: wallet.id,
            type: "CREDIT",
            amountPaise: booking.partnerEarningPaise,
            balanceAfterPaise: wallet.balancePaise,
            referenceType: "BOOKING",
            referenceId: bookingId,
            description: `Trip earnings for ${booking.bookingNumber}`,
          },
        });
        await tx.partnerProfile.update({
          where: { id: partnerId },
          data: {
            totalEarningsPaise: { increment: booking.partnerEarningPaise },
            completedTrips: { increment: 1 },
            totalTrips: { increment: 1 },
            isAvailable: true,
          },
        });
      }

      if (booking.orderId) {
        await tx.shipment.updateMany({ where: { orderId: booking.orderId }, data: { status: "DELIVERED", deliveredAt: new Date() } });
        await tx.order.updateMany({ where: { id: booking.orderId, status: { not: "DELIVERED" } }, data: { status: "DELIVERED", deliveredAt: new Date() } });
      }

      if (booking.paymentMethod === "COD") {
        const existing = await tx.payment.findFirst({ where: { bookingId } });
        if (!existing) {
          await tx.payment.create({
            data: {
              paymentNumber: `PAY-${booking.bookingNumber.slice(4)}`,
              bookingId,
              customerId: booking.customerId,
              method: "COD",
              status: "CAPTURED",
              amountPaise: booking.totalPaise,
              capturedAt: new Date(),
            },
          });
        } else if (existing.status === "PENDING") {
          await tx.payment.update({ where: { id: existing.id }, data: { status: "CAPTURED", capturedAt: new Date() } });
        }
        await tx.transportBooking.update({ where: { id: bookingId }, data: { paymentStatus: "CAPTURED" } });
      }
    });

    await import("../invoices/invoice.service")
      .then(({ invoiceService }) => invoiceService.ensureForBooking(bookingId))
      .catch(() => undefined);
  },

  async cancel(bookingId: string, reason: string, actor: { userId: string; isStaff: boolean }) {
    return this.updateStatus(bookingId, "CANCELLED", actor, { note: reason });
  },

  async statusFor(bookingId: string) {
    const booking = await prisma.transportBooking.findUnique({ where: { id: bookingId }, select: { status: true } });
    return booking?.status ?? null;
  },

  async getDeliveryOtps(bookingId: string, userId: string) {
    const booking = await prisma.transportBooking.findUnique({
      where: { id: bookingId },
      include: { stops: true },
    });
    if (!booking) throw AppError.notFound("Booking");
    if (booking.customerId !== userId) throw AppError.forbidden();
    const pickup = booking.stops.find((s) => s.type === "PICKUP");
    const drop = [...booking.stops].reverse().find((s) => s.type === "DROPOFF");
    const read = (sealed: string | null | undefined) => {
      if (!sealed) return null;
      try {
        const { decryptString } = require("../../utils/encryption") as typeof import("../../utils/encryption");
        return decryptString(sealed);
      } catch {
        return null;
      }
    };
    return { pickupOtp: read(pickup?.otpHash), deliveryOtp: read(drop?.otpHash) };
  },

  async activeForTracking() {
    return trackingService.activeSnapshots();
  },

  toBookingDto,
};

export type { BookingRecord };
