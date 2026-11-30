import { prisma } from "../../config/prisma";
import { AppError } from "../../common/errors";
import { hashPassword } from "../../utils/password";
import { recordAudit } from "../../middleware/audit";
import type { Permission } from "@flp/shared-constants";

export const staffService = {
  async list(params: { page: number; pageSize: number; search?: string }) {
    const where = {
      roles: { some: {} },
      deletedAt: null,
      ...(params.search
        ? {
            OR: [
              { fullName: { contains: params.search, mode: "insensitive" as const } },
              { email: { contains: params.search, mode: "insensitive" as const } },
            ],
          }
        : {}),
    };
    const [items, total] = await Promise.all([
      prisma.user.findMany({
        where,
        include: { roles: { include: { role: true } }, createdBy: { select: { fullName: true } } },
        orderBy: { createdAt: "desc" },
        skip: (params.page - 1) * params.pageSize,
        take: params.pageSize,
      }),
      prisma.user.count({ where }),
    ]);
    return {
      items: items.map((user) => ({
        id: user.id,
        fullName: user.fullName,
        email: user.email,
        phone: user.phone,
        status: user.status,
        lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
        createdAt: user.createdAt.toISOString(),
        roles: user.roles.map((r) => ({ key: r.role.key, name: r.role.name })),
        createdBy: user.createdBy?.fullName ?? null,
      })),
      total,
    };
  },

  async create(input: { fullName: string; email: string; phone?: string; password: string; roleKeys: string[] }, actorId: string) {
    const roles = await prisma.role.findMany({ where: { key: { in: input.roleKeys } } });
    if (roles.length !== input.roleKeys.length) throw AppError.validation("One or more roles do not exist");
    const canAssignSuperAdmin = roles.some((r) => r.key === "SUPER_ADMIN");
    if (canAssignSuperAdmin) {
      const actor = await prisma.user.findUnique({ where: { id: actorId }, include: { roles: { include: { role: true } } } });
      if (!actor?.roles.some((r) => r.role.key === "SUPER_ADMIN")) {
        throw AppError.forbidden("Only a Super Admin can grant the Super Admin role");
      }
    }

    const user = await prisma.user.create({
      data: {
        fullName: input.fullName,
        email: input.email,
        phone: input.phone ?? null,
        passwordHash: await hashPassword(input.password),
        accountType: "INDIVIDUAL",
        status: "ACTIVE",
        isEmailVerified: true,
        createdByUserId: actorId,
        roles: { create: roles.map((role) => ({ roleId: role.id })) },
      },
      include: { roles: { include: { role: true } } },
    });
    await recordAudit({ action: "staff.created", entityType: "User", entityId: user.id, after: { roleKeys: input.roleKeys }, userId: actorId });
    return { id: user.id, fullName: user.fullName, email: user.email, roles: user.roles.map((r) => r.role.key) };
  },

  async update(userId: string, input: { fullName?: string; phone?: string | null; status?: "ACTIVE" | "SUSPENDED"; roleKeys?: string[] }, actorId: string) {
    if (userId === actorId && input.status === "SUSPENDED") throw AppError.unprocessable("You cannot suspend your own account");
    const user = await prisma.user.findUnique({ where: { id: userId }, include: { roles: { include: { role: true } } } });
    if (!user) throw AppError.notFound("Staff member");

    if (input.roleKeys) {
      const roles = await prisma.role.findMany({ where: { key: { in: input.roleKeys } } });
      if (roles.length !== input.roleKeys.length) throw AppError.validation("One or more roles do not exist");
      await prisma.$transaction(async (tx) => {
        await tx.userRole.deleteMany({ where: { userId } });
        await tx.userRole.createMany({ data: roles.map((role) => ({ userId, roleId: role.id })) });
      });
    }

    const updated = await prisma.user.update({
      where: { id: userId },
      data: {
        ...(input.fullName ? { fullName: input.fullName } : {}),
        ...(input.phone !== undefined ? { phone: input.phone } : {}),
        ...(input.status ? { status: input.status } : {}),
      },
    });
    if (input.status === "SUSPENDED") {
      await prisma.refreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
    }
    await recordAudit({ action: "staff.updated", entityType: "User", entityId: userId, before: { status: user.status }, after: input, userId: actorId });
    return { id: updated.id, status: updated.status };
  },

  async activity(userId: string) {
    const logs = await prisma.auditLog.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 100 });
    return logs.map((log) => ({
      id: log.id,
      action: log.action,
      entityType: log.entityType,
      entityId: log.entityId,
      createdAt: log.createdAt.toISOString(),
      ip: log.ip,
    }));
  },

  async rolesWithPermissions() {
    const roles = await prisma.role.findMany({ include: { permissions: { include: { permission: true } } } });
    return roles.map((role) => ({ key: role.key, name: role.name, permissions: role.permissions.map((p) => p.permission.key as Permission) }));
  },
};
