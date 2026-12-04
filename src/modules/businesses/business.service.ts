import { prisma } from "../../config/prisma";
import { AppError } from "../../common/errors";
import { recordAudit } from "../../middleware/audit";
import { notifyUser } from "../notifications/notification.service";
import type { Prisma } from "@prisma/client";

export const businessService = {
  async mine(userId: string) {
    const memberships = await prisma.businessMember.findMany({
      where: { userId, isActive: true },
      include: {
        business: {
          include: {
            creditAccount: true,
            documents: true,
            members: { include: { user: { select: { id: true, fullName: true, email: true, phone: true } } } },
          },
        },
      },
    });
    return memberships.map((m) => ({ memberRole: m.role, ...m.business }));
  },

  async upsertMine(userId: string, input: Record<string, unknown>) {
    const existing = await prisma.business.findFirst({ where: { ownerUserId: userId } });
    const data = {
      legalName: String(input.legalName),
      tradeName: input.tradeName ? String(input.tradeName) : null,
      gstin: input.gstin ? String(input.gstin).toUpperCase() : null,
      pan: input.pan ? String(input.pan).toUpperCase() : null,
      businessType: String(input.businessType),
      contactEmail: input.contactEmail ? String(input.contactEmail) : null,
      contactPhone: String(input.contactPhone),
    };

    if (existing) {
      const updated = await prisma.business.update({
        where: { id: existing.id },
        data: {
          ...data,
          verificationStatus: existing.verificationStatus === "VERIFIED" && data.gstin === existing.gstin ? "VERIFIED" : "PENDING",
          rejectionReason: null,
        },
      });
      await recordAudit({ action: "business.updated", entityType: "Business", entityId: existing.id, after: data, userId });
      return updated;
    }

    const created = await prisma.business.create({
      data: {
        ...data,
        ownerUserId: userId,
        verificationStatus: "PENDING",
        members: { create: { userId, role: "OWNER", acceptedAt: new Date() } },
      },
    });
    await prisma.user.update({ where: { id: userId }, data: { accountType: "BUSINESS" } });
    await recordAudit({ action: "business.created", entityType: "Business", entityId: created.id, after: data, userId });
    return created;
  },

  async requireMember(userId: string, businessId: string, roles: ("OWNER" | "PURCHASER" | "FINANCE" | "VIEWER")[] = ["OWNER"]) {
    const member = await prisma.businessMember.findFirst({ where: { businessId, userId, isActive: true } });
    if (!member) throw AppError.forbidden("You do not have access to this business");
    if (!roles.includes(member.role)) throw AppError.forbidden("Your business role does not allow this action");
    return member;
  },

  async addDocument(userId: string, businessId: string, input: { type: string; documentNumber?: string | null; expiresAt?: string | null; fileUrl: string }) {
    await this.requireMember(userId, businessId, ["OWNER", "FINANCE"]);
    const document = await prisma.businessDocument.create({
      data: {
        businessId,
        type: input.type as never,
        documentNumber: input.documentNumber ?? null,
        expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
        fileUrl: input.fileUrl,
      },
    });
    await prisma.business.update({ where: { id: businessId }, data: { verificationStatus: "UNDER_REVIEW" } });
    await recordAudit({ action: "business.document_uploaded", entityType: "BusinessDocument", entityId: document.id, after: { type: input.type }, userId });
    return document;
  },

  async inviteMember(userId: string, businessId: string, input: { email?: string; phone?: string; role: "PURCHASER" | "FINANCE" | "VIEWER" }) {
    await this.requireMember(userId, businessId, ["OWNER"]);
    const invitee = await prisma.user.findFirst({
      where: input.email ? { email: input.email } : { phone: input.phone },
    });
    if (!invitee) throw AppError.notFound("User with that email or phone");
    const member = await prisma.businessMember.upsert({
      where: { businessId_userId: { businessId, userId: invitee.id } },
      create: { businessId, userId: invitee.id, role: input.role },
      update: { role: input.role, isActive: true },
    });
    await notifyUser({
      userId: invitee.id,
      title: "Business access granted",
      body: `You were added to a business account with the ${input.role.toLowerCase()} role.`,
      type: "BUSINESS",
      push: true,
    });
    return member;
  },

  async removeMember(userId: string, businessId: string, memberUserId: string) {
    const owner = await this.requireMember(userId, businessId, ["OWNER"]);
    if (memberUserId === userId) throw AppError.unprocessable("The owner cannot be removed");
    await prisma.businessMember.updateMany({ where: { businessId, userId: memberUserId }, data: { isActive: false } });
    void owner;
    return { success: true };
  },

  async requestCredit(userId: string, businessId: string, amountPaise: number, days: number) {
    await this.requireMember(userId, businessId, ["OWNER", "FINANCE"]);
    const business = await prisma.business.findUnique({ where: { id: businessId } });
    if (!business) throw AppError.notFound("Business");
    if (business.verificationStatus !== "VERIFIED") throw AppError.unprocessable("Business verification must be completed first");
    const account = await prisma.businessCreditAccount.upsert({
      where: { businessId },
      create: { businessId, limitPaise: 0, days, status: "REQUESTED" },
      update: { days, status: "REQUESTED" },
    });
    await prisma.business.update({ where: { id: businessId }, data: { creditStatus: "REQUESTED", creditLimitPaise: amountPaise, creditDays: days } });
    await recordAudit({ action: "business.credit_requested", entityType: "BusinessCreditAccount", entityId: account.id, after: { amountPaise, days }, userId });
    return account;
  },

  /* ----------------------------------------------------------------- admin */

  async list(params: { page: number; pageSize: number; search?: string; verificationStatus?: string; businessType?: string }) {
    const where: Prisma.BusinessWhereInput = {
      ...(params.verificationStatus ? { verificationStatus: params.verificationStatus as never } : {}),
      ...(params.businessType ? { businessType: params.businessType } : {}),
      ...(params.search
        ? {
            OR: [
              { legalName: { contains: params.search, mode: "insensitive" } },
              { tradeName: { contains: params.search, mode: "insensitive" } },
              { gstin: { contains: params.search.toUpperCase() } },
            ],
          }
        : {}),
    };
    const [items, total] = await Promise.all([
      prisma.business.findMany({
        where,
        include: {
          owner: { select: { id: true, fullName: true, phone: true, email: true } },
          creditAccount: true,
          documents: true,
          _count: { select: { orders: true, members: true } },
        },
        orderBy: { createdAt: "desc" },
        skip: (params.page - 1) * params.pageSize,
        take: params.pageSize,
      }),
      prisma.business.count({ where }),
    ]);

    // Order roll-up for the current page, so an admin can see activity per business.
    const ids = items.map((business) => business.id);
    const grouped = ids.length
      ? await prisma.order.groupBy({
          by: ["businessId", "status"],
          where: { businessId: { in: ids } },
          _count: { _all: true },
          _sum: { totalPaise: true },
        })
      : [];

    const stats = new Map<string, { orders: number; live: number; completed: number; revenuePaise: number; lastOrderAt?: Date }>();
    for (const id of ids) stats.set(id, { orders: 0, live: 0, completed: 0, revenuePaise: 0 });
    for (const row of grouped) {
      if (!row.businessId) continue;
      const entry = stats.get(row.businessId);
      if (!entry) continue;
      entry.orders += row._count._all;
      if (["PLACED", "CONFIRMED", "PROCESSING", "PACKED", "READY_FOR_DISPATCH"].includes(row.status)) entry.live += row._count._all;
      if (row.status === "DELIVERED") {
        entry.completed += row._count._all;
        entry.revenuePaise += row._sum.totalPaise ?? 0;
      }
    }

    const latest = ids.length
      ? await prisma.order.groupBy({ by: ["businessId"], where: { businessId: { in: ids } }, _max: { placedAt: true } })
      : [];
    for (const row of latest) {
      if (!row.businessId) continue;
      const entry = stats.get(row.businessId);
      if (entry) entry.lastOrderAt = row._max.placedAt ?? undefined;
    }

    return {
      items: items.map((business) => ({
        ...business,
        stats: stats.get(business.id) ?? { orders: 0, live: 0, completed: 0, revenuePaise: 0 },
      })),
      total,
    };
  },

  async orders(businessId: string, limit = 100) {
    const business = await prisma.business.findUnique({ where: { id: businessId }, select: { id: true } });
    if (!business) throw AppError.notFound("Business");
    return prisma.order.findMany({
      where: { businessId },
      include: {
        items: { select: { id: true, productName: true, quantity: true, unitPricePaise: true, lineTotalPaise: true } },
        customer: { select: { id: true, fullName: true, phone: true } },
      },
      orderBy: { placedAt: "desc" },
      take: limit,
    });
  },

  async get(id: string) {
    const business = await prisma.business.findUnique({
      where: { id },
      include: {
        owner: { select: { id: true, fullName: true, phone: true, email: true } },
        creditAccount: true,
        documents: true,
        members: { include: { user: { select: { id: true, fullName: true, email: true, phone: true } } } },
        orders: { orderBy: { placedAt: "desc" }, take: 20 },
        invoices: { orderBy: { issuedAt: "desc" }, take: 10 },
      },
    });
    if (!business) throw AppError.notFound("Business");
    return business;
  },

  async verify(id: string, action: "APPROVE" | "REJECT" | "REQUEST_CHANGES", note: string | undefined, actorId: string) {
    const business = await prisma.business.findUnique({ where: { id }, include: { documents: true, owner: true } });
    if (!business) throw AppError.notFound("Business");
    if (!business.gstin) throw AppError.unprocessable("A GSTIN is required before verification");
    if (action === "APPROVE" && business.documents.length === 0) {
      throw AppError.unprocessable("Upload at least one business document before verifying");
    }
    const verificationStatus = action === "APPROVE" ? "VERIFIED" : action === "REJECT" ? "REJECTED" : "UNDER_REVIEW";
    const updated = await prisma.business.update({
      where: { id },
      data: {
        verificationStatus,
        ...(action === "APPROVE" ? { verifiedAt: new Date(), verifiedByUserId: actorId, rejectionReason: null } : {}),
        ...(action === "REJECT" ? { rejectionReason: note ?? "Verification rejected" } : {}),
      },
    });
    await notifyUser({
      userId: business.ownerUserId,
      title: `Business ${verificationStatus.toLowerCase().replaceAll("_", " ")}`,
      body: action === "APPROVE" ? "Your business account is verified. Wholesale pricing is now available." : note ?? "Please review your business documents.",
      type: "BUSINESS",
      push: true,
    });
    await recordAudit({ action: "business.verification", entityType: "Business", entityId: id, after: { verificationStatus, note }, userId: actorId });
    return updated;
  },

  async reviewCredit(businessId: string, action: "APPROVE" | "REJECT", limitPaise: number, days: number, actorId: string) {
    const business = await prisma.business.findUnique({ where: { id: businessId } });
    if (!business) throw AppError.notFound("Business");
    if (business.verificationStatus !== "VERIFIED") throw AppError.unprocessable("Verify the business before approving credit");
    const status = action === "APPROVE" ? "APPROVED" : "REJECTED";
    const account = await prisma.businessCreditAccount.upsert({
      where: { businessId },
      create: { businessId, limitPaise: action === "APPROVE" ? limitPaise : 0, days, status },
      update: { limitPaise: action === "APPROVE" ? limitPaise : 0, days, status, ...(action === "APPROVE" ? { approvedAt: new Date(), approvedByUserId: actorId } : {}) },
    });
    await prisma.business.update({ where: { id: businessId }, data: { creditStatus: status, creditLimitPaise: action === "APPROVE" ? limitPaise : 0, creditDays: days } });
    await notifyUser({
      userId: business.ownerUserId,
      title: action === "APPROVE" ? "Credit approved" : "Credit request rejected",
      body: action === "APPROVE" ? `Your business can now buy on credit up to ₹${(limitPaise / 100).toFixed(0)} with ${days} day terms.` : "Your credit request was rejected.",
      type: "BUSINESS",
      push: true,
    });
    await recordAudit({ action: "business.credit_decision", entityType: "BusinessCreditAccount", entityId: account.id, after: { status, limitPaise, days }, userId: actorId });
    return account;
  },
};
