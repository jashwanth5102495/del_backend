import { prisma } from "../../config/prisma";
import { AppError } from "../../common/errors";
import { recordAudit } from "../../middleware/audit";
import { notifyUser } from "../notifications/notification.service";
import { encryptString } from "../../utils/encryption";
import { dispatchService } from "../dispatch/dispatch.service";
import { bookingInclude, toBookingDto } from "../bookings/booking.mapper";
import { emitToPartner, EVENTS } from "../../sockets/emitter";
import type { PartnerSummaryDto } from "@flp/shared-types";
import type { Prisma } from "@prisma/client";

const ACTIVE_STATUSES = ["PARTNER_ACCEPTED", "EN_ROUTE_PICKUP", "AT_PICKUP", "LOADED", "IN_TRANSIT", "NEARING_DESTINATION"] as const;

export const REQUIRED_PARTNER_DOCUMENTS = ["DRIVING_LICENCE", "AADHAAR"] as const;
export const REQUIRED_VEHICLE_DOCUMENTS = ["VEHICLE_RC", "VEHICLE_INSURANCE"] as const;

function startOfDay(date = new Date()): Date {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
}

function toPartnerSummary(partner: {
  id: string;
  userId: string;
  status: string;
  isOnline: boolean;
  rating: number;
  totalTrips: number;
  lastLatitude: number | null;
  lastLongitude: number | null;
  lastLocationAt: Date | null;
  user: { fullName: string; phone: string | null; avatarUrl: string | null };
  vehicles: { id: string; registrationNumber: string; categoryId: string; capacityKg: number; isActive: boolean; verificationStatus: string; category: { name: string } }[];
}): PartnerSummaryDto {
  return {
    id: partner.id,
    userId: partner.userId,
    fullName: partner.user.fullName,
    phone: partner.user.phone ?? "",
    rating: partner.rating,
    totalTrips: partner.totalTrips,
    status: partner.status as PartnerSummaryDto["status"],
    isOnline: partner.isOnline,
    photoUrl: partner.user.avatarUrl,
    vehicle: partner.vehicles[0]
      ? {
          id: partner.vehicles[0].id,
          registrationNumber: partner.vehicles[0].registrationNumber,
          categoryId: partner.vehicles[0].categoryId,
          categoryName: partner.vehicles[0].category.name,
          capacityKg: partner.vehicles[0].capacityKg,
          isActive: partner.vehicles[0].isActive,
          verificationStatus: partner.vehicles[0].verificationStatus as never,
        }
      : null,
    lastLocation:
      partner.lastLatitude !== null && partner.lastLongitude !== null && partner.lastLocationAt
        ? { latitude: partner.lastLatitude, longitude: partner.lastLongitude, recordedAt: partner.lastLocationAt.toISOString() }
        : null,
  };
}

export const partnerService = {
  /* ------------------------------------------------------------- admin */

  async list(params: { page: number; pageSize: number; search?: string; status?: string; onlineOnly?: boolean }) {
    const where: Prisma.PartnerProfileWhereInput = {
      ...(params.status ? { status: params.status as never } : {}),
      ...(params.onlineOnly ? { isOnline: true } : {}),
      ...(params.search
        ? {
            OR: [
              { user: { fullName: { contains: params.search, mode: "insensitive" } } },
              { user: { phone: { contains: params.search } } },
              { drivingLicenceNumber: { contains: params.search, mode: "insensitive" } },
            ],
          }
        : {}),
    };
    const [items, total] = await Promise.all([
      prisma.partnerProfile.findMany({
        where,
        include: {
          user: { select: { id: true, fullName: true, phone: true, email: true, status: true, avatarUrl: true } },
          vehicles: { include: { category: true } },
          documents: true,
          wallet: true,
        },
        orderBy: { createdAt: "desc" },
        skip: (params.page - 1) * params.pageSize,
        take: params.pageSize,
      }),
      prisma.partnerProfile.count({ where }),
    ]);
    return { items, total };
  },

  async getById(id: string) {
    const partner = await prisma.partnerProfile.findUnique({
      where: { id },
      include: {
        user: { select: { id: true, fullName: true, phone: true, email: true, status: true, avatarUrl: true, createdAt: true } },
        vehicles: { include: { category: true, documents: true } },
        documents: true,
        bankAccount: true,
        wallet: { include: { transactions: { orderBy: { createdAt: "desc" }, take: 20 } } },
        assignments: { orderBy: { assignedAt: "desc" }, take: 10, include: { booking: { select: { bookingNumber: true, status: true, totalPaise: true } } } },
        payouts: { orderBy: { requestedAt: "desc" }, take: 10 },
      },
    });
    if (!partner) throw AppError.notFound("Partner");
    return partner;
  },

  async verify(partnerId: string, action: "APPROVE" | "REJECT" | "REQUEST_CHANGES", note: string | undefined, actorId: string) {
    const partner = await prisma.partnerProfile.findUnique({
      where: { id: partnerId },
      include: { documents: true, vehicles: { include: { documents: true } } },
    });
    if (!partner) throw AppError.notFound("Partner");

    if (action === "APPROVE") {
      const approvedTypes = new Set(partner.documents.filter((d) => d.status === "APPROVED").map((d) => d.type));
      const missing = REQUIRED_PARTNER_DOCUMENTS.filter((type) => !approvedTypes.has(type));
      if (missing.length > 0) {
        throw AppError.unprocessable(`Approve these partner documents first: ${missing.join(", ")}`);
      }
      const vehicle = partner.vehicles[0];
      if (!vehicle) throw AppError.unprocessable("The partner has no registered vehicle");
      const approvedVehicleDocs = new Set(vehicle.documents.filter((d) => d.status === "APPROVED").map((d) => d.type));
      const missingVehicle = REQUIRED_VEHICLE_DOCUMENTS.filter((type) => !approvedVehicleDocs.has(type));
      if (missingVehicle.length > 0) {
        throw AppError.unprocessable(`Approve these vehicle documents first: ${missingVehicle.join(", ")}`);
      }
    }

    const status = action === "APPROVE" ? "VERIFIED" : action === "REJECT" ? "REJECTED" : "PENDING_VERIFICATION";
    const updated = await prisma.partnerProfile.update({
      where: { id: partnerId },
      data: {
        status,
        ...(action === "APPROVE" ? { approvedAt: new Date(), approvedByUserId: actorId } : {}),
        ...(action === "REJECT" ? { rejectionReason: note ?? "Documents rejected" } : {}),
      },
    });

    await notifyUser({
      userId: partner.userId,
      title: action === "APPROVE" ? "Partner account verified" : action === "REJECT" ? "Verification rejected" : "More information needed",
      body:
        action === "APPROVE"
          ? "You can now go online and start receiving trips."
          : note ?? "Please review your documents and resubmit.",
      type: "PARTNER",
      push: true,
    });
    await recordAudit({ action: "partner.verification", entityType: "PartnerProfile", entityId: partnerId, after: { status, note }, userId: actorId });
    return updated;
  },

  async suspend(partnerId: string, suspended: boolean, actorId: string) {
    const updated = await prisma.partnerProfile.update({
      where: { id: partnerId },
      data: { status: suspended ? "SUSPENDED" : "VERIFIED", isOnline: false, isAvailable: false },
    });
    await recordAudit({ action: "partner.suspension", entityType: "PartnerProfile", entityId: partnerId, after: { suspended }, userId: actorId });
    return updated;
  },

  async reviewDocument(documentId: string, action: "APPROVE" | "REJECT" | "REQUEST_CHANGES", note: string | undefined, actorId: string) {
    const document = await prisma.partnerDocument.findUnique({ where: { id: documentId }, include: { partner: true } });
    if (!document) throw AppError.notFound("Document");
    const status = action === "APPROVE" ? "APPROVED" : action === "REJECT" ? "REJECTED" : "PENDING";
    const updated = await prisma.partnerDocument.update({
      where: { id: documentId },
      data: { status, reviewedByUserId: actorId, reviewedAt: new Date(), rejectionReason: action === "APPROVE" ? null : note ?? null },
    });
    await notifyUser({
      userId: document.partner.userId,
      title: `Document ${status.toLowerCase()}`,
      body: `${document.type.replaceAll("_", " ").toLowerCase()} ${status === "APPROVED" ? "was approved" : "needs attention"}${note ? `: ${note}` : ""}`,
      type: "PARTNER",
      push: true,
    });
    await recordAudit({ action: "partner.document_review", entityType: "PartnerDocument", entityId: documentId, after: { status, note }, userId: actorId });
    return updated;
  },

  /* ----------------------------------------------------------- partner */

  async me(userId: string) {
    const partner = await prisma.partnerProfile.findUnique({
      where: { userId },
      include: {
        vehicles: { include: { category: true, documents: true } },
        documents: true,
        bankAccount: true,
        wallet: true,
        user: { select: { fullName: true, phone: true, avatarUrl: true, email: true } },
      },
    });
    if (!partner) throw AppError.notFound("Partner profile");
    return {
      ...toPartnerSummary(partner),
      email: partner.user.email,
      status: partner.status,
      drivingLicenceNumber: partner.drivingLicenceNumber,
      drivingLicenceExpiry: partner.drivingLicenceExpiry?.toISOString() ?? null,
      city: partner.city,
      state: partner.state,
      isAvailable: partner.isAvailable,
      rating: partner.rating,
      completedTrips: partner.completedTrips,
      totalEarningsPaise: partner.totalEarningsPaise,
      walletBalancePaise: partner.wallet?.balancePaise ?? 0,
      documents: partner.documents,
      bankAccount: partner.bankAccount
        ? {
            accountHolderName: partner.bankAccount.accountHolderName,
            last4: partner.bankAccount.accountNumberLast4,
            ifscCode: partner.bankAccount.ifscCode,
            bankName: partner.bankAccount.bankName,
            isVerified: partner.bankAccount.isVerified,
          }
        : null,
      vehicles: partner.vehicles,
    };
  },

  async onboard(userId: string, input: Record<string, unknown>) {
    const existing = await prisma.partnerProfile.findUnique({ where: { userId } });
    const partner = await prisma.partnerProfile.upsert({
      where: { userId },
      create: {
        userId,
        status: "PENDING_VERIFICATION",
        drivingLicenceNumber: String(input.drivingLicenceNumber ?? ""),
        drivingLicenceExpiry: input.drivingLicenceExpiry ? new Date(String(input.drivingLicenceExpiry)) : null,
        dateOfBirth: input.dateOfBirth ? new Date(String(input.dateOfBirth)) : null,
        experienceYears: Number(input.experienceYears ?? 0),
        addressLine: input.addressLine ? String(input.addressLine) : null,
        city: input.city ? String(input.city) : null,
        state: input.state ? String(input.state) : null,
        pincode: input.pincode ? String(input.pincode) : null,
      },
      update: {
        drivingLicenceNumber: String(input.drivingLicenceNumber ?? existing?.drivingLicenceNumber ?? ""),
        drivingLicenceExpiry: input.drivingLicenceExpiry ? new Date(String(input.drivingLicenceExpiry)) : existing?.drivingLicenceExpiry ?? null,
        dateOfBirth: input.dateOfBirth ? new Date(String(input.dateOfBirth)) : existing?.dateOfBirth ?? null,
        experienceYears: Number(input.experienceYears ?? existing?.experienceYears ?? 0),
        addressLine: input.addressLine ? String(input.addressLine) : existing?.addressLine ?? null,
        city: input.city ? String(input.city) : existing?.city ?? null,
        state: input.state ? String(input.state) : existing?.state ?? null,
        pincode: input.pincode ? String(input.pincode) : existing?.pincode ?? null,
        ...(existing && ["REGISTERED", "REJECTED"].includes(existing.status) ? { status: "PENDING_VERIFICATION" } : {}),
      },
    });
    await recordAudit({ action: "partner.onboarding", entityType: "PartnerProfile", entityId: partner.id, after: { status: partner.status }, userId });
    return this.me(userId);
  },

  async setAvailability(userId: string, isOnline: boolean, latitude?: number, longitude?: number) {
    const partner = await prisma.partnerProfile.findUnique({ where: { userId } });
    if (!partner) throw AppError.notFound("Partner profile");
    if (isOnline && partner.status !== "VERIFIED") {
      throw AppError.forbidden("Your account must be verified before you can go on duty");
    }
    const updated = await prisma.partnerProfile.update({
      where: { id: partner.id },
      data: {
        isOnline,
        isAvailable: isOnline ? partner.isAvailable || !partner.currentVehicleId : false,
        ...(typeof latitude === "number" && typeof longitude === "number"
          ? { lastLatitude: latitude, lastLongitude: longitude, lastLocationAt: new Date() }
          : {}),
      },
    });
    // Going off duty withdraws every pending offer so no stale request is left open.
    if (!isOnline) {
      await prisma.driverAssignment.updateMany({
        where: { partnerId: partner.id, status: "PENDING" },
        data: { status: "EXPIRED" },
      });
    }
    emitToPartner(partner.id, "partner:availability", { isOnline: updated.isOnline });
    return { isOnline: updated.isOnline, isAvailable: updated.isAvailable };
  },

  async listVehicles(userId: string) {
    const partner = await prisma.partnerProfile.findUnique({ where: { userId } });
    if (!partner) throw AppError.notFound("Partner profile");
    return prisma.vehicle.findMany({ where: { partnerId: partner.id }, include: { category: true, documents: true }, orderBy: { createdAt: "desc" } });
  },

  async addVehicle(userId: string, input: Record<string, unknown>) {
    const partner = await prisma.partnerProfile.findUnique({ where: { userId } });
    if (!partner) throw AppError.notFound("Partner profile");
    const category = await prisma.vehicleCategory.findUnique({ where: { id: String(input.categoryId) } });
    if (!category) throw AppError.validation("Truck category not found");
    const capacityKg = Number(input.capacityKg ?? category.capacityKg);
    if (capacityKg > category.capacityKg) {
      throw AppError.unprocessable(`A ${category.name} cannot exceed ${category.capacityKg} kg capacity`);
    }
    const created = await prisma.vehicle.create({
      data: {
        partnerId: partner.id,
        categoryId: category.id,
        registrationNumber: String(input.registrationNumber).toUpperCase(),
        make: input.make ? String(input.make) : null,
        model: input.model ? String(input.model) : null,
        capacityKg,
        bodyType: input.bodyType ? String(input.bodyType) : null,
        verificationStatus: "PENDING",
      },
    });
    await recordAudit({ action: "vehicle.registered", entityType: "Vehicle", entityId: created.id, after: { registrationNumber: created.registrationNumber }, userId });
    return created;
  },

  async updateVehicle(userId: string, vehicleId: string, input: Record<string, unknown>) {
    const partner = await prisma.partnerProfile.findUnique({ where: { userId } });
    if (!partner) throw AppError.notFound("Partner profile");
    const vehicle = await prisma.vehicle.findFirst({ where: { id: vehicleId, partnerId: partner.id } });
    if (!vehicle) throw AppError.notFound("Vehicle");
    return prisma.vehicle.update({
      where: { id: vehicleId },
      data: {
        ...(input.make !== undefined ? { make: input.make ? String(input.make) : null } : {}),
        ...(input.model !== undefined ? { model: input.model ? String(input.model) : null } : {}),
        ...(input.bodyType !== undefined ? { bodyType: input.bodyType ? String(input.bodyType) : null } : {}),
        ...(input.isActive !== undefined ? { isActive: Boolean(input.isActive) } : {}),
      },
    });
  },

  async uploadDocument(userId: string, input: { type: string; documentNumber?: string | null; expiresAt?: string | null; fileUrl: string; vehicleId?: string | null }) {
    const partner = await prisma.partnerProfile.findUnique({ where: { userId } });
    if (!partner) throw AppError.notFound("Partner profile");
    if (input.vehicleId) {
      const vehicle = await prisma.vehicle.findFirst({ where: { id: input.vehicleId, partnerId: partner.id } });
      if (!vehicle) throw AppError.notFound("Vehicle");
    }
    const document = await prisma.partnerDocument.create({
      data: {
        partnerId: partner.id,
        vehicleId: input.vehicleId ?? null,
        type: input.type as never,
        documentNumber: input.documentNumber ?? null,
        expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
        fileUrl: input.fileUrl,
        status: "PENDING",
      },
    });
    if (partner.status === "REGISTERED") {
      await prisma.partnerProfile.update({ where: { id: partner.id }, data: { status: "PENDING_VERIFICATION" } });
    }
    await recordAudit({ action: "partner.document_uploaded", entityType: "PartnerDocument", entityId: document.id, after: { type: input.type }, userId });
    return document;
  },

  async listDocuments(userId: string) {
    const partner = await prisma.partnerProfile.findUnique({ where: { userId } });
    if (!partner) throw AppError.notFound("Partner profile");
    return prisma.partnerDocument.findMany({ where: { partnerId: partner.id }, orderBy: { createdAt: "desc" } });
  },

  async saveBankAccount(userId: string, input: { accountHolderName: string; accountNumber: string; ifscCode: string; bankName: string; branch?: string | null }) {
    const partner = await prisma.partnerProfile.findUnique({ where: { userId } });
    if (!partner) throw AppError.notFound("Partner profile");
    const encrypted = encryptString(input.accountNumber);
    const last4 = input.accountNumber.slice(-4);
    const account = await prisma.partnerBankAccount.upsert({
      where: { partnerId: partner.id },
      create: {
        partnerId: partner.id,
        accountHolderName: input.accountHolderName,
        accountNumberEncrypted: encrypted,
        accountNumberLast4: last4,
        ifscCode: input.ifscCode,
        bankName: input.bankName,
        branch: input.branch ?? null,
      },
      update: {
        accountHolderName: input.accountHolderName,
        accountNumberEncrypted: encrypted,
        accountNumberLast4: last4,
        ifscCode: input.ifscCode,
        bankName: input.bankName,
        branch: input.branch ?? null,
        isVerified: false,
      },
    });
    return { accountHolderName: account.accountHolderName, last4: account.accountNumberLast4, bankName: account.bankName, ifscCode: account.ifscCode };
  },

  async earnings(userId: string) {
    const partner = await prisma.partnerProfile.findUnique({ where: { userId }, include: { wallet: true } });
    if (!partner) throw AppError.notFound("Partner profile");
    const dayStart = startOfDay();
    const weekStart = startOfDay(new Date(Date.now() - 6 * 24 * 60 * 60 * 1000));
    const monthStart = startOfDay(new Date(Date.now() - 29 * 24 * 60 * 60 * 1000));

    const [today, week, month, lifetime, commissions] = await Promise.all([
      prisma.commission.aggregate({ where: { partnerId: partner.id, createdAt: { gte: dayStart } }, _sum: { partnerEarningPaise: true } }),
      prisma.commission.aggregate({ where: { partnerId: partner.id, createdAt: { gte: weekStart } }, _sum: { partnerEarningPaise: true } }),
      prisma.commission.aggregate({ where: { partnerId: partner.id, createdAt: { gte: monthStart } }, _sum: { partnerEarningPaise: true } }),
      prisma.commission.aggregate({ where: { partnerId: partner.id }, _sum: { partnerEarningPaise: true, commissionPaise: true } }),
      prisma.commission.findMany({
        where: { partnerId: partner.id },
        orderBy: { createdAt: "desc" },
        take: 20,
        include: { booking: { select: { bookingNumber: true } } },
      }),
    ]);

    return {
      todayPaise: today._sum.partnerEarningPaise ?? 0,
      weekPaise: week._sum.partnerEarningPaise ?? 0,
      monthPaise: month._sum.partnerEarningPaise ?? 0,
      lifetimePaise: lifetime._sum.partnerEarningPaise ?? 0,
      platformCommissionPaise: lifetime._sum.commissionPaise ?? 0,
      pendingPayoutPaise: partner.wallet?.pendingPaise ?? 0,
      walletBalancePaise: partner.wallet?.balancePaise ?? 0,
      completedTrips: partner.completedTrips,
      recentTrips: commissions.map((c) => ({
        id: c.id,
        bookingNumber: c.booking?.bookingNumber ?? null,
        earningPaise: c.partnerEarningPaise,
        commissionPaise: c.commissionPaise,
        createdAt: c.createdAt.toISOString(),
      })),
    };
  },

  async openRequests(userId: string) {
    const partner = await prisma.partnerProfile.findUnique({ where: { userId } });
    if (!partner) throw AppError.notFound("Partner profile");
    // Off duty partners are never shown trip requests.
    if (!partner.isOnline) return [];
    const offers = await prisma.driverAssignment.findMany({
      where: { partnerId: partner.id, status: "PENDING", expiresAt: { gt: new Date() } },
      include: {
        booking: {
          include: { stops: { orderBy: { sequence: "asc" } }, cargo: true, vehicleCategory: true },
        },
      },
      orderBy: { assignedAt: "desc" },
    });
    return offers.map((offer) => {
      const pickup = offer.booking.stops.find((s) => s.type === "PICKUP");
      const drop = [...offer.booking.stops].reverse().find((s) => s.type === "DROPOFF");
      return {
        offerId: offer.id,
        bookingId: offer.bookingId,
        bookingNumber: offer.booking.bookingNumber,
        expiresAt: offer.expiresAt?.toISOString() ?? null,
        pickup: pickup ? { label: `${pickup.addressLine}, ${pickup.city}`, latitude: pickup.latitude, longitude: pickup.longitude } : null,
        dropoff: drop ? { label: `${drop.addressLine}, ${drop.city}`, latitude: drop.latitude, longitude: drop.longitude } : null,
        distanceKm: offer.booking.distanceKm,
        estimatedDurationMinutes: offer.booking.estimatedDurationMinutes,
        cargo: offer.booking.cargo,
        vehicleCategory: offer.booking.vehicleCategory?.name ?? null,
        estimatedEarningPaise: offer.booking.partnerEarningPaise,
        paymentMethod: offer.booking.paymentMethod,
        totalPaise: offer.booking.totalPaise,
      };
    });
  },

  async respondToOffer(userId: string, bookingId: string, action: "ACCEPT" | "REJECT", reason?: string) {
    const partner = await prisma.partnerProfile.findUnique({ where: { userId } });
    if (!partner) throw AppError.notFound("Partner profile");
    if (partner.status !== "VERIFIED") throw AppError.forbidden("Your partner account is not verified");
    if (action === "ACCEPT") {
      if (!partner.isOnline) throw AppError.forbidden("Go on duty before accepting trips");
      const booking = await dispatchService.acceptOffer(bookingId, partner.id, userId);
      emitToPartner(partner.id, EVENTS.BOOKING_ACCEPTED, { bookingId });
      return booking;
    }
    await dispatchService.rejectOffer(bookingId, partner.id, reason);
    return { success: true };
  },

  async trips(userId: string, filter: "active" | "completed" | "all", page: number, pageSize: number) {
    const partner = await prisma.partnerProfile.findUnique({ where: { userId } });
    if (!partner) throw AppError.notFound("Partner profile");
    const where: Prisma.TransportBookingWhereInput = {
      assignments: { some: { partnerId: partner.id, status: "ACCEPTED" } },
      ...(filter === "active"
        ? { status: { in: [...ACTIVE_STATUSES, "ASSIGNED"] } }
        : filter === "completed"
          ? { status: { in: ["DELIVERED", "COMPLETED"] } }
          : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.transportBooking.findMany({
        where,
        include: bookingInclude,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.transportBooking.count({ where }),
    ]);
    return { items: rows.map((row) => toBookingDto(row)), total };
  },

  async updateTripStatus(userId: string, bookingId: string, status: string, otp?: string, proofOfDelivery?: Record<string, unknown>) {
    const partner = await prisma.partnerProfile.findUnique({ where: { userId } });
    if (!partner) throw AppError.notFound("Partner profile");
    const { bookingService } = await import("../bookings/booking.service");
    return bookingService.updateStatus(
      bookingId,
      status as never,
      { userId, isStaff: false, partnerId: partner.id, actorName: partner.id },
      { otp, proofOfDelivery: proofOfDelivery as never },
    );
  },

  async wallet(userId: string) {
    const partner = await prisma.partnerProfile.findUnique({ where: { userId }, include: { wallet: { include: { transactions: { orderBy: { createdAt: "desc" }, take: 50 } } } } });
    if (!partner) throw AppError.notFound("Partner profile");
    const payouts = await prisma.payout.findMany({ where: { partnerId: partner.id }, orderBy: { requestedAt: "desc" }, take: 20 });
    return {
      balancePaise: partner.wallet?.balancePaise ?? 0,
      pendingPaise: partner.wallet?.pendingPaise ?? 0,
      lifetimePaidPaise: partner.wallet?.lifetimePaidPaise ?? 0,
      transactions: partner.wallet?.transactions ?? [],
      payouts,
    };
  },

  async requestPayout(userId: string, amountPaise: number, note?: string) {
    const partner = await prisma.partnerProfile.findUnique({ where: { userId }, include: { wallet: true, bankAccount: true } });
    if (!partner) throw AppError.notFound("Partner profile");
    if (partner.status !== "VERIFIED") throw AppError.forbidden("Only verified partners can request payouts");
    if (!partner.bankAccount) throw AppError.unprocessable("Add your bank account before requesting a payout");
    if (!partner.wallet || partner.wallet.balancePaise < amountPaise) throw AppError.unprocessable("Payout amount exceeds your available balance");

    const payout = await prisma.$transaction(async (tx) => {
      const wallet = await tx.partnerWallet.update({
        where: { partnerId: partner.id },
        data: { balancePaise: { decrement: amountPaise }, pendingPaise: { increment: amountPaise } },
      });
      await tx.partnerWalletTransaction.create({
        data: {
          walletId: wallet.id,
          type: "HOLD",
          amountPaise,
          balanceAfterPaise: wallet.balancePaise,
          referenceType: "PAYOUT_REQUEST",
          description: note ?? "Payout requested",
        },
      });
      return tx.payout.create({
        data: { payoutNumber: `POT-${Date.now().toString(36).toUpperCase()}`, partnerId: partner.id, amountPaise, status: "REQUESTED", note: note ?? null },
      });
    });
    await recordAudit({ action: "payout.requested", entityType: "Payout", entityId: payout.id, after: { amountPaise }, userId });
    return payout;
  },
};

export type { PartnerSummaryDto };
