import type { Prisma } from "@prisma/client";
import { prisma } from "../../config/prisma";
import { AppError } from "../../common/errors";
import { recordAudit } from "../../middleware/audit";
import type { CreatePartnerApplicationInput } from "./partner-application.validation";

export const partnerApplicationService = {
  async pendingCount() {
    const count = await prisma.partnerApplication.count({ where: { status: "PENDING" } });
    return { count };
  },

  async create(input: CreatePartnerApplicationInput) {
    const emptyToNull = (value?: string | null) => (value && value.trim().length > 0 ? value.trim() : null);

    const application = await prisma.partnerApplication.create({
      data: {
        fullName: input.fullName,
        email: input.email.toLowerCase(),
        phone: input.phone,
        dateOfBirth: emptyToNull(input.dateOfBirth),
        gender: emptyToNull(input.gender),
        address: emptyToNull(input.address),
        partnerType: emptyToNull(input.partnerType),
        kitchenName: emptyToNull(input.kitchenName),
        city: emptyToNull(input.city),
        pincode: emptyToNull(input.pincode),
        experienceYears: emptyToNull(input.experienceYears),
        fssaiNumber: emptyToNull(input.fssaiNumber),
        gstin: emptyToNull(input.gstin),
        about: emptyToNull(input.about),
        documents: (input.documents ?? []) as Prisma.InputJsonValue,
        status: "PENDING",
      },
      select: { id: true, fullName: true, status: true, createdAt: true },
    });

    return application;
  },

  async list(params: { page: number; pageSize: number; search?: string; status?: string }) {
    const search = params.search?.trim();
    const where: Prisma.PartnerApplicationWhereInput = {
      ...(params.status ? { status: params.status } : {}),
      ...(search
        ? {
            OR: [
              { fullName: { contains: search, mode: "insensitive" } },
              { email: { contains: search, mode: "insensitive" } },
              { phone: { contains: search } },
              { kitchenName: { contains: search, mode: "insensitive" } },
              { city: { contains: search, mode: "insensitive" } },
            ],
          }
        : {}),
    };

    const [items, total] = await Promise.all([
      prisma.partnerApplication.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (params.page - 1) * params.pageSize,
        take: params.pageSize,
      }),
      prisma.partnerApplication.count({ where }),
    ]);

    return { items, total };
  },

  async getById(id: string) {
    const application = await prisma.partnerApplication.findUnique({ where: { id } });
    if (!application) throw AppError.notFound("Partner application");
    return application;
  },

  async setStatus(id: string, status: "PENDING" | "APPROVED" | "REJECTED", note: string | undefined, reviewerUserId: string) {
    const application = await prisma.partnerApplication.findUnique({ where: { id } });
    if (!application) throw AppError.notFound("Partner application");
    if (application.status !== "PENDING") {
      throw AppError.badRequest("Application has already been reviewed");
    }

    let createdPartnerId: string | null = null;

    if (status === "APPROVED") {
      // Create User + PartnerProfile in a transaction so the partner can log in immediately
      const result = await prisma.$transaction(async (tx) => {
        // Avoid duplicate if the phone is already a user
        const existing = await tx.user.findFirst({
          where: { phone: application.phone },
          select: { id: true, partnerProfile: { select: { id: true } } },
        });

        let userId: string;
        let partnerId: string;

        if (existing) {
          userId = existing.id;
          if (existing.partnerProfile) {
            partnerId = existing.partnerProfile.id;
          } else {
            const pp = await tx.partnerProfile.create({
              data: {
                userId,
                city: application.city ?? undefined,
                approvedAt: new Date(),
                approvedByUserId: reviewerUserId,
                status: "VERIFIED",
              },
            });
            partnerId = pp.id;
          }
        } else {
          const user = await tx.user.create({
            data: {
              fullName: application.fullName,
              email: application.email || undefined,
              phone: application.phone,
              accountType: "INDIVIDUAL",
              isPhoneVerified: true,
              partnerProfile: {
                create: {
                  city: application.city ?? undefined,
                  approvedAt: new Date(),
                  approvedByUserId: reviewerUserId,
                  status: "VERIFIED",
                },
              },
            },
            select: { id: true, partnerProfile: { select: { id: true } } },
          });
          userId = user.id;
          partnerId = user.partnerProfile!.id;
        }

        const updated = await tx.partnerApplication.update({
          where: { id },
          data: {
            status: "APPROVED",
            reviewNote: note ?? null,
            reviewedByUserId: reviewerUserId,
            reviewedAt: new Date(),
          },
        });

        return { updated, partnerId };
      });

      createdPartnerId = result.partnerId;

      await recordAudit({
        action: "partner_application.approved",
        entityType: "PartnerApplication",
        entityId: id,
        userId: reviewerUserId,
      });

      return { ...result.updated, createdPartnerId };
    }

    // REJECTED path
    const updated = await prisma.partnerApplication.update({
      where: { id },
      data: {
        status,
        reviewNote: note ?? null,
        reviewedByUserId: reviewerUserId,
        reviewedAt: new Date(),
      },
    });

    await recordAudit({
      action: `partner_application.${status.toLowerCase()}`,
      entityType: "PartnerApplication",
      entityId: updated.id,
      userId: reviewerUserId,
    });

    return { ...updated, createdPartnerId };
  },
};
