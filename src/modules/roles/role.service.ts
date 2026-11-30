import { prisma } from "../../config/prisma";
import { AppError } from "../../common/errors";
import { PERMISSIONS } from "@flp/shared-constants";
import { recordAudit } from "../../middleware/audit";

export const roleService = {
  async list() {
    const roles = await prisma.role.findMany({
      include: { permissions: { include: { permission: true } }, _count: { select: { users: true } } },
      orderBy: { name: "asc" },
    });
    return roles.map((role) => ({
      id: role.id,
      key: role.key,
      name: role.name,
      description: role.description,
      isSystem: role.isSystem,
      userCount: role._count.users,
      permissions: role.permissions.map((p) => p.permission.key),
    }));
  },

  async listPermissions() {
    return prisma.permission.findMany({ orderBy: { key: "asc" } });
  },

  async create(input: { key: string; name: string; description?: string; permissions: string[] }, actorId: string) {
    const key = input.key.toUpperCase().replace(/[^A-Z0-9_]/g, "_");
    const existing = await prisma.role.findUnique({ where: { key } });
    if (existing) throw AppError.conflict("A role with this key already exists");
    const permissionRows = await prisma.permission.findMany({ where: { key: { in: input.permissions } } });
    if (permissionRows.length !== input.permissions.length) throw AppError.validation("One or more permissions are unknown");

    const role = await prisma.role.create({
      data: {
        key,
        name: input.name,
        description: input.description ?? null,
        isSystem: false,
        permissions: { create: permissionRows.map((p) => ({ permissionId: p.id })) },
      },
      include: { permissions: { include: { permission: true } } },
    });
    await recordAudit({ action: "role.created", entityType: "Role", entityId: role.id, after: { key, permissions: input.permissions }, userId: actorId });
    return role;
  },

  async update(id: string, input: { name?: string; description?: string; permissions?: string[] }, actorId: string) {
    const role = await prisma.role.findUnique({ where: { id }, include: { permissions: true } });
    if (!role) throw AppError.notFound("Role");
    if (role.key === "SUPER_ADMIN" && input.permissions) {
      throw AppError.forbidden("Super Admin permissions cannot be reduced through the API");
    }
    const permissionRows = input.permissions
      ? await prisma.permission.findMany({ where: { key: { in: input.permissions } } })
      : null;

    const updated = await prisma.$transaction(async (tx) => {
      if (permissionRows) {
        await tx.rolePermission.deleteMany({ where: { roleId: id } });
        if (permissionRows.length > 0) {
          await tx.rolePermission.createMany({ data: permissionRows.map((p) => ({ roleId: id, permissionId: p.id })) });
        }
      }
      return tx.role.update({
        where: { id },
        data: {
          ...(input.name ? { name: input.name } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
        },
        include: { permissions: { include: { permission: true } } },
      });
    });
    await recordAudit({ action: "role.updated", entityType: "Role", entityId: id, after: input, userId: actorId });
    return updated;
  },

  async remove(id: string, actorId: string) {
    const role = await prisma.role.findUnique({ where: { id }, include: { _count: { select: { users: true } } } });
    if (!role) throw AppError.notFound("Role");
    if (role.isSystem) throw AppError.forbidden("System roles cannot be deleted");
    if (role._count.users > 0) throw AppError.conflict("Reassign the staff using this role first");
    await prisma.role.delete({ where: { id } });
    await recordAudit({ action: "role.deleted", entityType: "Role", entityId: id, userId: actorId });
    return { success: true };
  },

  async syncPermissionCatalogue() {
    for (const key of PERMISSIONS) {
      await prisma.permission.upsert({ where: { key }, create: { key }, update: {} });
    }
  },
};
