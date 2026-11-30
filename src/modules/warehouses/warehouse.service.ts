import { prisma } from "../../config/prisma";
import { AppError } from "../../common/errors";
import { recordAudit } from "../../middleware/audit";

export const warehouseService = {
  async list(activeOnly = false) {
    return prisma.warehouse.findMany({
      where: activeOnly ? { isActive: true } : {},
      orderBy: { createdAt: "asc" },
      include: { _count: { select: { inventory: true } } },
    });
  },
  async get(id: string) {
    const warehouse = await prisma.warehouse.findUnique({
      where: { id },
      include: {
        inventory: { include: { product: { select: { id: true, name: true, sku: true, unit: true } } } },
        staff: { include: { user: { select: { id: true, fullName: true, email: true } } } },
      },
    });
    if (!warehouse) throw AppError.notFound("Warehouse");
    return warehouse;
  },
  async create(input: Record<string, unknown>, userId: string) {
    const created = await prisma.warehouse.create({ data: input as never });
    await recordAudit({ action: "warehouse.created", entityType: "Warehouse", entityId: created.id, after: input, userId });
    return created;
  },
  async update(id: string, input: Record<string, unknown>, userId: string) {
    const existing = await prisma.warehouse.findUnique({ where: { id } });
    if (!existing) throw AppError.notFound("Warehouse");
    const updated = await prisma.warehouse.update({ where: { id }, data: input as never });
    await recordAudit({ action: "warehouse.updated", entityType: "Warehouse", entityId: id, before: existing, after: input, userId });
    return updated;
  },
  async assignStaff(id: string, userIds: string[], actorId: string) {
    await prisma.$transaction(async (tx) => {
      await tx.warehouseStaff.deleteMany({ where: { warehouseId: id } });
      if (userIds.length > 0) {
        await tx.warehouseStaff.createMany({ data: userIds.map((userId) => ({ warehouseId: id, userId })) });
      }
    });
    await recordAudit({ action: "warehouse.staff_assigned", entityType: "Warehouse", entityId: id, after: { userIds }, userId: actorId });
    return this.get(id);
  },
};
