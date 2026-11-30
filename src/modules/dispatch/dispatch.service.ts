import { prisma } from "../../config/prisma";
import { AppError } from "../../common/errors";
import { settingsService } from "../settings/settings.service";
import { appendStageOnce } from "../tracking/timeline.service";
import { notifyUser } from "../notifications/notification.service";
import { broadcastBookingEvent, EVENTS, emitToDispatch, emitToPartner } from "../../sockets/emitter";
import { haversineKm } from "../../utils/geo";
import { bookingInclude, toBookingDto } from "../bookings/booking.mapper";
import { recordAudit } from "../../middleware/audit";
import type { Prisma } from "@prisma/client";

const ACTIVE_BOOKING_STATUSES = ["ASSIGNED", "PARTNER_ACCEPTED", "EN_ROUTE_PICKUP", "AT_PICKUP", "LOADED", "IN_TRANSIT", "NEARING_DESTINATION"] as const;

export const dispatchService = {
  /**
   * Offers the booking to the best eligible partner: verified, online, available,
   * matching vehicle category, not already offered, nearest to pickup.
   */
  async offerToNextPartner(bookingId: string) {
    const booking = await prisma.transportBooking.findUnique({
      where: { id: bookingId },
      include: { stops: true, cargo: true, assignments: true, vehicleCategory: true },
    });
    if (!booking) return null;
    if (!["PENDING_ASSIGNMENT", "SEARCHING_PARTNER", "REJECTED_BY_PARTNER"].includes(booking.status)) return null;

    const pickup = booking.stops.find((s) => s.type === "PICKUP") ?? booking.stops[0];
    if (!pickup) return null;

    const offeredIds = booking.assignments.map((a) => a.partnerId);
    const busy = await prisma.driverAssignment.findMany({
      where: {
        status: { in: ["PENDING", "ACCEPTED"] },
        booking: { status: { in: [...ACTIVE_BOOKING_STATUSES] } },
        bookingId: { not: bookingId },
      },
      select: { partnerId: true },
    });
    const busyIds = [...new Set(busy.map((b) => b.partnerId))];

    const candidates = await prisma.partnerProfile.findMany({
      where: {
        status: "VERIFIED",
        isOnline: true,
        isAvailable: true,
        id: { notIn: [...offeredIds, ...busyIds] },
        vehicles: { some: { categoryId: booking.vehicleCategoryId, isActive: true, verificationStatus: "VERIFIED" } },
      },
      include: {
        user: { select: { fullName: true } },
        vehicles: { where: { categoryId: booking.vehicleCategoryId, isActive: true, verificationStatus: "VERIFIED" }, take: 1 },
      },
      take: 25,
    });

    if (candidates.length === 0) {
      await prisma.transportBooking.update({ where: { id: bookingId }, data: { status: "SEARCHING_PARTNER", assignedPartnerId: null, vehicleId: null } });
      emitToDispatch(EVENTS.OFFER_EXPIRED, { bookingId, reason: "no_partners_available" });
      return null;
    }

    const ranked = candidates
      .map((partner) => ({
        partner,
        distanceKm:
          partner.lastLatitude !== null && partner.lastLongitude !== null
            ? haversineKm({ latitude: partner.lastLatitude, longitude: partner.lastLongitude }, { latitude: pickup.latitude, longitude: pickup.longitude })
            : Number.POSITIVE_INFINITY,
      }))
      .sort((a, b) => a.distanceKm - b.distanceKm);

    const best = ranked[0]!;
    const config = await settingsService.getConfig();
    const expiresAt = new Date(Date.now() + config.dispatchOfferTtlSeconds * 1000);
    const vehicle = best.partner.vehicles[0];
    if (!vehicle) return null;

    const assignment = await prisma.$transaction(async (tx) => {
      const created = await tx.driverAssignment.create({
        data: {
          bookingId,
          partnerId: best.partner.id,
          vehicleId: vehicle.id,
          status: "PENDING",
          expiresAt,
        },
      });
      await tx.transportBooking.update({
        where: { id: bookingId },
        data: {
          status: "SEARCHING_PARTNER",
          assignedPartnerId: best.partner.id,
          vehicleId: vehicle.id,
          offerExpiresAt: expiresAt,
        },
      });
      return created;
    });

    const payload = {
      bookingId,
      offerId: assignment.id,
      bookingNumber: booking.bookingNumber,
      pickup: { label: `${pickup.addressLine}, ${pickup.city}`, latitude: pickup.latitude, longitude: pickup.longitude },
      dropoff: (() => {
        const drop = [...booking.stops].reverse().find((s) => s.type === "DROPOFF");
        return drop ? { label: `${drop.addressLine}, ${drop.city}`, latitude: drop.latitude, longitude: drop.longitude } : null;
      })(),
      distanceKm: booking.distanceKm,
      estimatedDurationMinutes: booking.estimatedDurationMinutes,
      cargo: booking.cargo
        ? { category: booking.cargo.cargoCategory, weightKg: booking.cargo.weightKg, quantity: booking.cargo.quantity }
        : null,
      vehicleCategory: booking.vehicleCategory?.name ?? null,
      estimatedEarningPaise: booking.partnerEarningPaise,
      paymentMethod: booking.paymentMethod,
      expiresAt: expiresAt.toISOString(),
    };

    emitToPartner(best.partner.id, EVENTS.OFFER_CREATED, payload);
    emitToDispatch(EVENTS.OFFER_CREATED, payload);
    await notifyUser({
      userId: best.partner.userId,
      title: "New trip offer",
      body: `${booking.vehicleCategory?.name ?? "Truck"} • ${booking.distanceKm} km • ₹${(booking.partnerEarningPaise / 100).toFixed(0)} earnings. Respond within ${config.dispatchOfferTtlSeconds}s.`,
      type: "OFFER",
      data: { bookingId, offerId: assignment.id },
      push: true,
    });

    return assignment;
  },

  async acceptOffer(bookingId: string, partnerId: string, userId: string) {
    const assignment = await prisma.driverAssignment.findFirst({
      where: { bookingId, partnerId, status: "PENDING" },
      include: { booking: { include: { stops: true } }, vehicle: true },
    });
    if (!assignment) throw AppError.notFound("Open offer");
    if (assignment.expiresAt && assignment.expiresAt < new Date()) {
      await prisma.driverAssignment.update({ where: { id: assignment.id }, data: { status: "EXPIRED", respondedAt: new Date() } });
      throw AppError.unprocessable("This offer has expired. Waiting for the next request.");
    }

    await prisma.$transaction(async (tx) => {
      await tx.driverAssignment.update({
        where: { id: assignment.id },
        data: { status: "ACCEPTED", acceptedAt: new Date(), respondedAt: new Date() },
      });
      await tx.driverAssignment.updateMany({
        where: { bookingId, id: { not: assignment.id }, status: "PENDING" },
        data: { status: "CANCELLED", respondedAt: new Date() },
      });
      await tx.transportBooking.update({
        where: { id: bookingId },
        data: {
          status: "PARTNER_ACCEPTED",
          assignedPartnerId: partnerId,
          vehicleId: assignment.vehicleId,
          offerExpiresAt: null,
        },
      });
      await tx.partnerProfile.update({
        where: { id: partnerId },
        data: { isAvailable: false, currentVehicleId: assignment.vehicleId },
      });
      await tx.trip.upsert({
        where: { bookingId },
        create: { bookingId, partnerId, vehicleId: assignment.vehicleId, status: "CREATED" },
        update: { partnerId, vehicleId: assignment.vehicleId, status: "CREATED" },
      });
      await tx.tripStatusHistory.create({
        data: { tripId: (await tx.trip.findUniqueOrThrow({ where: { bookingId } })).id, status: "CREATED", createdByUserId: userId },
      });
    });

    await appendStageOnce({
      bookingId,
      stage: "PARTNER_ASSIGNED",
      status: "PARTNER_ACCEPTED",
      description: "A partner has accepted your booking and will head to the pickup location.",
      actorUserId: userId,
    });

    const booking = await prisma.transportBooking.findUnique({ where: { id: bookingId }, include: bookingInclude });
    broadcastBookingEvent({ id: bookingId, customerId: assignment.booking.customerId, assignedPartnerId: partnerId }, EVENTS.BOOKING_ACCEPTED, {
      bookingId,
      partnerId,
      status: "PARTNER_ACCEPTED",
    });
    await notifyUser({
      userId: assignment.booking.customerId,
      title: "Partner assigned",
      body: "Your driver has accepted the booking and is preparing for pickup.",
      type: "BOOKING",
      data: { bookingId },
      push: true,
    });
    await recordAudit({ action: "dispatch.offer_accepted", entityType: "TransportBooking", entityId: bookingId, userId });
    return booking ? toBookingDto(booking) : null;
  },

  async rejectOffer(bookingId: string, partnerId: string, reason?: string) {
    const assignment = await prisma.driverAssignment.findFirst({ where: { bookingId, partnerId, status: "PENDING" } });
    if (!assignment) throw AppError.notFound("Open offer");
    await prisma.$transaction(async (tx) => {
      await tx.driverAssignment.update({
        where: { id: assignment.id },
        data: { status: "REJECTED", respondedAt: new Date(), rejectionReason: reason ?? null },
      });
      await tx.transportBooking.update({
        where: { id: bookingId },
        data: { status: "PENDING_ASSIGNMENT", assignedPartnerId: null, vehicleId: null, offerExpiresAt: null },
      });
    });
    emitToDispatch(EVENTS.OFFER_EXPIRED, { bookingId, partnerId, reason: "rejected" });
    await this.offerToNextPartner(bookingId);
    return { success: true };
  },

  /** Operations assigns a partner directly; the partner sees it as an accepted trip. */
  async manualAssign(bookingId: string, partnerId: string, vehicleId: string, actorId: string, note?: string) {
    const [booking, partner, vehicle] = await Promise.all([
      prisma.transportBooking.findUnique({ where: { id: bookingId }, include: { stops: true } }),
      prisma.partnerProfile.findUnique({ where: { id: partnerId }, include: { user: true } }),
      prisma.vehicle.findUnique({ where: { id: vehicleId } }),
    ]);
    if (!booking) throw AppError.notFound("Booking");
    if (!partner) throw AppError.notFound("Partner");
    if (partner.status !== "VERIFIED") throw AppError.unprocessable("Partner is not verified yet");
    if (!vehicle) throw AppError.notFound("Vehicle");
    if (vehicle.partnerId !== partnerId) throw AppError.validation("The vehicle does not belong to this partner");
    if (vehicle.categoryId !== booking.vehicleCategoryId) {
      throw AppError.validation("Vehicle category does not match the booking requirement");
    }
    if (["DELIVERED", "COMPLETED", "CANCELLED"].includes(booking.status)) {
      throw AppError.unprocessable("This booking is already closed");
    }

    await prisma.$transaction(async (tx) => {
      await tx.driverAssignment.updateMany({ where: { bookingId, status: "PENDING" }, data: { status: "CANCELLED", respondedAt: new Date() } });
      await tx.driverAssignment.create({
        data: {
          bookingId,
          partnerId,
          vehicleId,
          status: "ACCEPTED",
          assignedByUserId: actorId,
          acceptedAt: new Date(),
          respondedAt: new Date(),
        },
      });
      await tx.transportBooking.update({
        where: { id: bookingId },
        data: { status: "PARTNER_ACCEPTED", assignedPartnerId: partnerId, vehicleId, offerExpiresAt: null },
      });
      await tx.partnerProfile.update({ where: { id: partnerId }, data: { isAvailable: false, currentVehicleId: vehicleId } });
      const trip = await tx.trip.upsert({
        where: { bookingId },
        create: { bookingId, partnerId, vehicleId, status: "CREATED" },
        update: { partnerId, vehicleId, status: "CREATED" },
      });
      await tx.tripStatusHistory.create({
        data: { tripId: trip.id, status: "CREATED", note: note ?? "Assigned by operations", createdByUserId: actorId },
      });
    });

    await appendStageOnce({ bookingId, stage: "PARTNER_ASSIGNED", status: "PARTNER_ACCEPTED", description: "Operations assigned a partner to your booking." });
    broadcastBookingEvent({ id: bookingId, customerId: booking.customerId, assignedPartnerId: partnerId }, EVENTS.BOOKING_ASSIGNED, {
      bookingId,
      partnerId,
      status: "PARTNER_ACCEPTED",
    });
    await notifyUser({
      userId: booking.customerId,
      title: "Partner assigned",
      body: `${partner.user.fullName} will handle your booking.`,
      type: "BOOKING",
      data: { bookingId },
      push: true,
    });
    await notifyUser({
      userId: partner.userId,
      title: "New assigned trip",
      body: `You have been assigned booking ${booking.bookingNumber}.`,
      type: "BOOKING",
      data: { bookingId },
      push: true,
    });
    await recordAudit({ action: "dispatch.manual_assign", entityType: "TransportBooking", entityId: bookingId, after: { partnerId, vehicleId }, userId: actorId });

    const updated = await prisma.transportBooking.findUnique({ where: { id: bookingId }, include: bookingInclude });
    return updated ? toBookingDto(updated) : null;
  },

  /** Expires stale offers and moves the booking to the next partner. */
  async expireOffers(): Promise<number> {
    const stale = await prisma.driverAssignment.findMany({
      where: { status: "PENDING", expiresAt: { lt: new Date() } },
      select: { id: true, bookingId: true, partnerId: true },
      take: 100,
    });
    for (const offer of stale) {
      await prisma.driverAssignment.update({ where: { id: offer.id }, data: { status: "EXPIRED", respondedAt: new Date() } });
      emitToDispatch(EVENTS.OFFER_EXPIRED, { bookingId: offer.bookingId, partnerId: offer.partnerId, reason: "timeout" });
      await prisma.transportBooking.updateMany({
        where: { id: offer.bookingId, status: "SEARCHING_PARTNER" },
        data: { status: "PENDING_ASSIGNMENT", assignedPartnerId: null, vehicleId: null, offerExpiresAt: null },
      });
      await this.offerToNextPartner(offer.bookingId).catch(() => undefined);
    }
    return stale.length;
  },

  async queue(page = 1, pageSize = 20) {
    const where: Prisma.TransportBookingWhereInput = { status: { in: ["PENDING_ASSIGNMENT", "SEARCHING_PARTNER", "REJECTED_BY_PARTNER"] } };
    const [rows, total] = await Promise.all([
      prisma.transportBooking.findMany({
        where,
        include: bookingInclude,
        orderBy: { createdAt: "asc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.transportBooking.count({ where }),
    ]);
    return { items: rows.map((row) => toBookingDto(row)), total };
  },

  async availablePartners(categoryId?: string) {
    const partners = await prisma.partnerProfile.findMany({
      where: {
        status: "VERIFIED",
        isOnline: true,
        isAvailable: true,
        ...(categoryId ? { vehicles: { some: { categoryId, isActive: true } } } : {}),
      },
      include: {
        user: { select: { fullName: true, phone: true } },
        vehicles: { where: { isActive: true }, include: { category: { select: { name: true } } } },
      },
      take: 100,
    });
    return partners.map((p) => ({
      id: p.id,
      name: p.user.fullName,
      phone: p.user.phone,
      rating: p.rating,
      completedTrips: p.completedTrips,
      lastLatitude: p.lastLatitude,
      lastLongitude: p.lastLongitude,
      lastLocationAt: p.lastLocationAt?.toISOString() ?? null,
      vehicles: p.vehicles.map((v) => ({
        id: v.id,
        registrationNumber: v.registrationNumber,
        categoryId: v.categoryId,
        categoryName: v.category.name,
        capacityKg: v.capacityKg,
      })),
    }));
  },
};
