import type { Prisma } from "@prisma/client";
import type { BookingDto, PartnerSummaryDto, TrackingEventDto } from "@flp/shared-types";

export const bookingInclude = {
  stops: { orderBy: { sequence: "asc" } },
  cargo: true,
  vehicleCategory: true,
  vehicle: true,
  business: { select: { legalName: true } },
  customer: { select: { fullName: true } },
  quotation: true,
  trip: true,
  assignments: {
    orderBy: { assignedAt: "desc" },
    include: {
      partner: {
        include: {
          user: { select: { fullName: true, phone: true, avatarUrl: true } },
          vehicles: { where: { isActive: true }, take: 1 },
        },
      },
      vehicle: true,
    },
  },
} satisfies Prisma.TransportBookingInclude;

export type BookingRecord = Prisma.TransportBookingGetPayload<{ include: typeof bookingInclude }>;

export function acceptedAssignment(booking: BookingRecord) {
  return booking.assignments.find((a) => a.status === "ACCEPTED") ?? null;
}

export function toPartnerSummary(assignment: BookingRecord["assignments"][number] | null, vehicle: BookingRecord["vehicle"]): PartnerSummaryDto | null {
  if (!assignment) return null;
  const partner = assignment.partner;
  return {
    id: partner.id,
    userId: partner.userId,
    fullName: partner.user.fullName,
    phone: partner.user.phone ?? "",
    rating: partner.rating,
    totalTrips: partner.totalTrips,
    status: partner.status,
    isOnline: partner.isOnline,
    photoUrl: partner.user.avatarUrl,
    vehicle: vehicle
      ? {
          id: vehicle.id,
          registrationNumber: vehicle.registrationNumber,
          categoryId: vehicle.categoryId,
          capacityKg: vehicle.capacityKg,
          isActive: vehicle.isActive,
          verificationStatus: vehicle.verificationStatus,
        }
      : null,
    lastLocation:
      partner.lastLatitude !== null && partner.lastLongitude !== null && partner.lastLocationAt
        ? {
            latitude: partner.lastLatitude,
            longitude: partner.lastLongitude,
            recordedAt: partner.lastLocationAt.toISOString(),
            heading: partner.lastLocationHeading,
          }
        : null,
  };
}

export function toBookingDto(booking: BookingRecord, timeline: TrackingEventDto[] = []): BookingDto {
  const assignment = acceptedAssignment(booking);
  const cargo = booking.cargo;
  return {
    id: booking.id,
    bookingNumber: booking.bookingNumber,
    bookingType: booking.bookingType,
    status: booking.status,
    vehicleCategoryId: booking.vehicleCategoryId,
    vehicleCategoryName: booking.vehicleCategory?.name ?? null,
    customerId: booking.customerId,
    customerName: booking.customer?.fullName,
    businessName: booking.business?.legalName ?? null,
    cargo: {
      cargoCategory: cargo?.cargoCategory ?? "",
      description: cargo?.description ?? "",
      weightKg: cargo?.weightKg ?? 0,
      quantity: cargo?.quantity ?? 0,
      packages: cargo?.packages ?? null,
      lengthCm: cargo?.lengthCm ?? null,
      widthCm: cargo?.widthCm ?? null,
      heightCm: cargo?.heightCm ?? null,
      isFragile: cargo?.isFragile ?? false,
      requiresRefrigeration: cargo?.requiresRefrigeration ?? false,
      specialInstructions: cargo?.specialInstructions ?? null,
    },
    stops: booking.stops.map((stop) => ({
      id: stop.id,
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
      scheduledAt: stop.scheduledAt?.toISOString() ?? null,
      notes: stop.notes,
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
    scheduledAt: booking.scheduledAt?.toISOString() ?? null,
    pickupWindowStart: booking.pickupWindowStart?.toISOString() ?? null,
    pickupWindowEnd: booking.pickupWindowEnd?.toISOString() ?? null,
    createdAt: booking.createdAt.toISOString(),
    assignedPartner: toPartnerSummary(assignment, booking.vehicle),
    vehicle: booking.vehicle
      ? {
          id: booking.vehicle.id,
          registrationNumber: booking.vehicle.registrationNumber,
          categoryId: booking.vehicle.categoryId,
          categoryName: booking.vehicleCategory?.name,
          make: booking.vehicle.make,
          model: booking.vehicle.model,
          capacityKg: booking.vehicle.capacityKg,
          bodyType: booking.vehicle.bodyType,
          isActive: booking.vehicle.isActive,
          verificationStatus: booking.vehicle.verificationStatus,
        }
      : null,
    quotation: booking.quotation
      ? {
          id: booking.quotation.id,
          quotationNumber: booking.quotation.quotationNumber,
          status: booking.quotation.status,
          bookingId: booking.quotation.bookingId,
          amountPaise: booking.quotation.amountPaise,
          taxPaise: booking.quotation.taxPaise,
          totalPaise: booking.quotation.totalPaise,
          validUntil: booking.quotation.validUntil.toISOString(),
          notes: booking.quotation.notes,
          createdAt: booking.quotation.createdAt.toISOString(),
        }
      : null,
    tracking: null,
    timeline,
  };
}
