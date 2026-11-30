import { prisma } from "../../config/prisma";
import { AppError } from "../../common/errors";
import { recordAudit } from "../../middleware/audit";

export const vehicleService = {
  async listCategories(includeInactive = false) {
    return prisma.vehicleCategory.findMany({
      where: includeInactive ? {} : { isActive: true },
      orderBy: { sortOrder: "asc" },
    });
  },

  async createCategory(input: Record<string, unknown>, userId: string) {
    const created = await prisma.vehicleCategory.create({ data: input as never });
    await recordAudit({ action: "vehicle_category.created", entityType: "VehicleCategory", entityId: created.id, after: input, userId });
    return created;
  },

  async updateCategory(id: string, input: Record<string, unknown>, userId: string) {
    const existing = await prisma.vehicleCategory.findUnique({ where: { id } });
    if (!existing) throw AppError.notFound("Truck category");
    const updated = await prisma.vehicleCategory.update({ where: { id }, data: input as never });
    await recordAudit({ action: "vehicle_category.updated", entityType: "VehicleCategory", entityId: id, before: existing, after: input, userId });
    return updated;
  },

  async list(params: { page: number; pageSize: number; search?: string; verificationStatus?: string; partnerId?: string }) {
    const where = {
      ...(params.partnerId ? { partnerId: params.partnerId } : {}),
      ...(params.verificationStatus ? { verificationStatus: params.verificationStatus as never } : {}),
      ...(params.search
        ? {
            OR: [
              { registrationNumber: { contains: params.search, mode: "insensitive" as const } },
              { partner: { user: { fullName: { contains: params.search, mode: "insensitive" as const } } } },
            ],
          }
        : {}),
    };
    const [items, total] = await Promise.all([
      prisma.vehicle.findMany({
        where,
        include: {
          partner: { include: { user: { select: { fullName: true, phone: true } } } },
          category: true,
          documents: true,
        },
        orderBy: { createdAt: "desc" },
        skip: (params.page - 1) * params.pageSize,
        take: params.pageSize,
      }),
      prisma.vehicle.count({ where }),
    ]);
    return { items, total };
  },

  async verify(vehicleId: string, decision: "APPROVE" | "REJECT" | "REQUEST_CHANGES", note: string | undefined, userId: string) {
    const vehicle = await prisma.vehicle.findUnique({ where: { id: vehicleId }, include: { documents: true } });
    if (!vehicle) throw AppError.notFound("Vehicle");
    const status = decision === "APPROVE" ? "VERIFIED" : decision === "REJECT" ? "REJECTED" : "PENDING";
    if (decision === "APPROVE") {
      const hasRc = vehicle.documents.some((d) => d.type === "VEHICLE_RC" && d.status === "APPROVED");
      if (!hasRc) throw AppError.unprocessable("Approve the RC document before verifying this vehicle");
    }
    const updated = await prisma.vehicle.update({ where: { id: vehicleId }, data: { verificationStatus: status } });
    await recordAudit({ action: "vehicle.verification", entityType: "Vehicle", entityId: vehicleId, before: { status: vehicle.verificationStatus }, after: { status, note }, userId });
    return updated;
  },

  async setActive(vehicleId: string, isActive: boolean, userId: string) {
    const updated = await prisma.vehicle.update({ where: { id: vehicleId }, data: { isActive } });
    await recordAudit({ action: "vehicle.status", entityType: "Vehicle", entityId: vehicleId, after: { isActive }, userId });
    return updated;
  },
};
