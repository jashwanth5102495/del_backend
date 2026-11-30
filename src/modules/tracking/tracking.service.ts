import { prisma } from "../../config/prisma";
import { AppError } from "../../common/errors";
import { logger } from "../../config/logger";
import { env } from "../../config/env";
import { getCachedLocation, setCachedLocation } from "../../config/redis";
import { estimateEtaMinutes, haversineKm, isValidCoordinate } from "../../utils/geo";
import { settingsService } from "../settings/settings.service";
import { appendStageOnce } from "./timeline.service";
import { emitToAdminTracking, emitToBooking, emitToPartner, emitToUser, EVENTS } from "../../sockets/emitter";
import type { TrackingEventDto, TrackingSnapshotDto } from "@flp/shared-types";

const ACTIVE_STATUSES = ["PARTNER_ACCEPTED", "EN_ROUTE_PICKUP", "AT_PICKUP", "LOADED", "IN_TRANSIT", "NEARING_DESTINATION"] as const;

export interface LocationInput {
  partnerId: string;
  userId: string;
  bookingId?: string;
  shipmentId?: string;
  latitude: number;
  longitude: number;
  heading?: number;
  speedKph?: number;
  accuracyMeters?: number;
  recordedAt: string;
  clientEventId?: string;
}

function serializeEvents(
  rows: { id: string; stage: string; status: string; title: string; description: string | null; occurredAt: Date; actorName: string | null }[],
): TrackingEventDto[] {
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

export const trackingService = {
  async recordLocation(input: LocationInput) {
    if (!isValidCoordinate(input.latitude, input.longitude)) {
      throw AppError.badRequest("Invalid GPS coordinates");
    }
    const recordedAt = new Date(input.recordedAt);
    if (Number.isNaN(recordedAt.getTime())) throw AppError.badRequest("Invalid location timestamp");
    if (recordedAt.getTime() > Date.now() + 60_000) throw AppError.badRequest("Location timestamp is in the future");

    const assignment = await prisma.driverAssignment.findFirst({
      where: {
        partnerId: input.partnerId,
        status: "ACCEPTED",
        ...(input.bookingId ? { bookingId: input.bookingId } : {}),
        booking: {
          status: { in: [...ACTIVE_STATUSES, "ASSIGNED"] },
          ...(input.shipmentId ? { shipment: { id: input.shipmentId } } : {}),
        },
      },
      include: { booking: { include: { stops: { orderBy: { sequence: "asc" } }, trip: true } }, partner: { include: { user: { select: { id: true } } } } },
    });
    if (!assignment) {
      throw AppError.forbidden("You can only publish location for an active trip assigned to you");
    }
    const booking = assignment.booking;

    // Deduplicate retried GPS batches using the client event id.
    if (input.clientEventId) {
      const duplicate = await prisma.trackingLocation.findFirst({
        where: { partnerId: input.partnerId, clientEventId: input.clientEventId },
        select: { id: true },
      });
      if (duplicate) return { accepted: true, duplicate: true, bookingId: booking.id };
    }

    await prisma.$transaction(async (tx) => {
      await tx.trackingLocation.create({
        data: {
          bookingId: booking.id,
          tripId: booking.trip?.id ?? null,
          partnerId: input.partnerId,
          latitude: input.latitude,
          longitude: input.longitude,
          heading: input.heading ?? null,
          speedKph: input.speedKph ?? null,
          accuracyMeters: input.accuracyMeters ?? null,
          recordedAt,
          clientEventId: input.clientEventId ?? null,
        },
      });
      await tx.partnerProfile.update({
        where: { id: input.partnerId },
        data: {
          lastLatitude: input.latitude,
          lastLongitude: input.longitude,
          lastLocationAt: recordedAt,
          lastLocationHeading: input.heading ?? null,
        },
      });
      // Keep the final odometer estimate for trip history.
      if (booking.trip && booking.status === "IN_TRANSIT") {
        await tx.trip.update({ where: { id: booking.trip.id }, data: { distanceTravelledKm: { increment: 0 } } });
      }
    });

    await setCachedLocation(input.partnerId, {
      latitude: input.latitude,
      longitude: input.longitude,
      recordedAt: recordedAt.toISOString(),
      heading: input.heading,
      speedKph: input.speedKph,
    });

    const drop = [...booking.stops].reverse().find((s) => s.type === "DROPOFF");
    const eta = drop
      ? estimateEtaMinutes({ latitude: input.latitude, longitude: input.longitude }, { latitude: drop.latitude, longitude: drop.longitude })
      : null;

    const payload = {
      bookingId: booking.id,
      orderId: booking.orderId,
      partnerId: input.partnerId,
      latitude: input.latitude,
      longitude: input.longitude,
      heading: input.heading ?? null,
      speedKph: input.speedKph ?? null,
      accuracyMeters: input.accuracyMeters ?? null,
      recordedAt: recordedAt.toISOString(),
      etaMinutes: eta?.etaMinutes ?? null,
      distanceRemainingKm: eta?.distanceKm ?? null,
      gpsStatus: "LIVE" as const,
    };

    emitToBooking(booking.id, EVENTS.DRIVER_LOCATION_UPDATE, payload);
    emitToUser(booking.customerId, EVENTS.DRIVER_LOCATION_UPDATE, payload);
    emitToAdminTracking(EVENTS.DRIVER_LOCATION_UPDATE, payload);
    emitToPartner(input.partnerId, EVENTS.DRIVER_LOCATION_UPDATE, payload);

    // Automatic "nearing destination" milestone, persisted once.
    if (booking.status === "IN_TRANSIT" && drop && eta && eta.distanceKm <= 3) {
      await prisma.transportBooking.update({ where: { id: booking.id }, data: { status: "NEARING_DESTINATION" } });
      await appendStageOnce({
        bookingId: booking.id,
        stage: "NEARING_DESTINATION",
        status: "NEARING_DESTINATION",
        description: `The vehicle is ${eta.distanceKm} km away.`,
      });
    }

    return { accepted: true, duplicate: false, bookingId: booking.id, etaMinutes: eta?.etaMinutes ?? null };
  },

  async getBookingSnapshot(bookingId: string): Promise<TrackingSnapshotDto> {
    const booking = await prisma.transportBooking.findUnique({
      where: { id: bookingId },
      include: {
        stops: { orderBy: { sequence: "asc" } },
        trip: true,
        vehicle: { include: { category: true } },
        assignments: {
          where: { status: "ACCEPTED" },
          take: 1,
          include: { partner: { include: { user: { select: { fullName: true, phone: true, avatarUrl: true } } } } },
        },
        timeline: { orderBy: { occurredAt: "asc" } },
      },
    });
    if (!booking) throw AppError.notFound("Booking");

    const assignment = booking.assignments[0] ?? null;
    const pickup = booking.stops.find((s) => s.type === "PICKUP") ?? booking.stops[0] ?? null;
    const drop = [...booking.stops].reverse().find((s) => s.type === "DROPOFF") ?? null;

    let lastLocation = null as TrackingSnapshotDto["lastLocation"];
    let lastAt: Date | null = null;
    if (assignment) {
      const cached = await getCachedLocation(assignment.partnerId);
      plan: {
        if (cached) {
          lastLocation = {
            latitude: cached.latitude,
            longitude: cached.longitude,
            heading: cached.heading ?? null,
            speedKph: cached.speedKph ?? null,
            recordedAt: cached.recordedAt,
          };
          lastAt = new Date(cached.recordedAt);
          break plan;
        }
        const row = await prisma.trackingLocation.findFirst({
          where: { bookingId },
          orderBy: { recordedAt: "desc" },
        });
        if (row) {
          lastLocation = {
            latitude: row.latitude,
            longitude: row.longitude,
            heading: row.heading,
            speedKph: row.speedKph,
            accuracyMeters: row.accuracyMeters,
            recordedAt: row.recordedAt.toISOString(),
          };
          lastAt = row.recordedAt;
        }
      }
    }

    const config = await settingsService.getConfig();
    const isStale = lastAt ? Date.now() - lastAt.getTime() > config.locationStaleSeconds * 1000 : false;
    const eta = lastLocation && drop
      ? estimateEtaMinutes(
          { latitude: lastLocation.latitude, longitude: lastLocation.longitude },
          { latitude: drop.latitude, longitude: drop.longitude },
        )
      : null;

    const totalKm = booking.distanceKm || (pickup && drop ? haversineKm({ latitude: pickup.latitude, longitude: pickup.longitude }, { latitude: drop.latitude, longitude: drop.longitude }) : 0);
    const progressPercent = eta && totalKm > 0 ? Math.max(0, Math.min(100, Math.round(((totalKm - eta.distanceKm) / totalKm) * 100))) : booking.status === "DELIVERED" || booking.status === "COMPLETED" ? 100 : 0;

    return {
      bookingId: booking.id,
      orderId: booking.orderId,
      status: booking.status,
      driver: assignment
        ? {
            id: assignment.partner.id,
            name: assignment.partner.user.fullName,
            phone: assignment.partner.user.phone ?? "",
            rating: assignment.partner.rating,
            photoUrl: assignment.partner.user.avatarUrl,
          }
        : null,
      vehicle: booking.vehicle
        ? {
            id: booking.vehicle.id,
            registrationNumber: booking.vehicle.registrationNumber,
            categoryId: booking.vehicle.categoryId,
            categoryName: booking.vehicle.category.name,
            make: booking.vehicle.make,
            model: booking.vehicle.model,
            capacityKg: booking.vehicle.capacityKg,
            bodyType: booking.vehicle.bodyType,
            isActive: booking.vehicle.isActive,
            verificationStatus: booking.vehicle.verificationStatus,
          }
        : null,
      lastLocation,
      pickup: pickup ? { latitude: pickup.latitude, longitude: pickup.longitude, label: `${pickup.addressLine}, ${pickup.city}` } : null,
      dropoff: drop ? { latitude: drop.latitude, longitude: drop.longitude, label: `${drop.addressLine}, ${drop.city}` } : null,
      routePolyline: null,
      distanceRemainingKm: eta?.distanceKm ?? null,
      etaMinutes: eta?.etaMinutes ?? null,
      etaAt: eta ? new Date(Date.now() + eta.etaMinutes * 60_000).toISOString() : null,
      progressPercent,
      updatedAt: lastAt?.toISOString() ?? null,
      isStale,
      gpsStatus: !lastAt ? "OFFLINE" : isStale ? "STALE" : "LIVE",
      timeline: serializeEvents(booking.timeline),
    };
  },

  async getOrderSnapshot(orderId: string): Promise<TrackingSnapshotDto> {
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      include: {
        shipments: { include: { booking: true }, orderBy: { createdAt: "asc" } },
        trackingEvents: { orderBy: { occurredAt: "asc" } },
      },
    });
    if (!order) throw AppError.notFound("Order");
    const bookingId = order.shipments.find((s) => s.booking)?.booking?.id;
    if (bookingId) {
      const snapshot = await this.getBookingSnapshot(bookingId);
      return { ...snapshot, orderId: order.id };
    }
    const address = (order.addressSnapshot ?? {}) as Record<string, unknown>;
    return {
      orderId: order.id,
      bookingId: null,
      status: order.status,
      driver: null,
      vehicle: null,
      lastLocation: null,
      pickup: null,
      dropoff:
        typeof address.latitude === "number" && typeof address.longitude === "number"
          ? { latitude: address.latitude, longitude: address.longitude, label: `${address.line1 ?? ""}, ${address.city ?? ""}` }
          : null,
      routePolyline: null,
      distanceRemainingKm: null,
      etaMinutes: null,
      etaAt: null,
      progressPercent: order.status === "DELIVERED" ? 100 : null,
      updatedAt: null,
      isStale: false,
      gpsStatus: "OFFLINE",
      timeline: serializeEvents(order.trackingEvents),
    };
  },

  async activeSnapshots(): Promise<TrackingSnapshotDto[]> {
    const bookings = await prisma.transportBooking.findMany({
      where: { status: { in: [...ACTIVE_STATUSES] } },
      select: { id: true },
      take: 200,
    });
    const snapshots = await Promise.all(
      bookings.map((b) => this.getBookingSnapshot(b.id).catch(() => null)),
    );
    return snapshots.filter((s): s is TrackingSnapshotDto => s !== null);
  },

  async locationHistory(bookingId: string, limit = 200) {
    const rows = await prisma.trackingLocation.findMany({
      where: { bookingId },
      orderBy: { recordedAt: "desc" },
      take: Math.min(limit, 1000),
    });
    return rows.map((row) => ({
      latitude: row.latitude,
      longitude: row.longitude,
      heading: row.heading,
      speedKph: row.speedKph,
      accuracyMeters: row.accuracyMeters,
      recordedAt: row.recordedAt.toISOString(),
    }));
  },

  /** Tracks whether a partner still has fresh GPS while on a trip (admin alarm). */
  async stalePartners() {
    const config = await settingsService.getConfig();
    const cutoff = new Date(Date.now() - config.locationStaleSeconds * 1000);
    const partners = await prisma.partnerProfile.findMany({
      where: { isOnline: true, lastLocationAt: { lt: cutoff } },
      select: { id: true, userId: true, lastLocationAt: true, user: { select: { fullName: true } } },
      take: 100,
    });
    return partners.map((p) => ({ id: p.id, name: p.user.fullName, lastLocationAt: p.lastLocationAt?.toISOString() ?? null }));
  },

  logStartup() {
    logger.info(
      { staleSeconds: env.LOCATION_STALE_SECONDS },
      "tracking ready: locations persist to PostgreSQL and are cached for live reads",
    );
  },
};
