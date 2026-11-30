import { prisma } from "../../config/prisma";
import type { Prisma } from "@prisma/client";

export const authUserInclude = {
  roles: { include: { role: { include: { permissions: { include: { permission: true } } } } } },
  customerProfile: true,
  partnerProfile: { select: { id: true, status: true } },
  businessMembers: { include: { business: { select: { id: true, legalName: true, verificationStatus: true } } } },
} satisfies Prisma.UserInclude;

export type AuthUserRecord = Prisma.UserGetPayload<{ include: typeof authUserInclude }>;

export const authRepository = {
  findByEmail(email: string) {
    return prisma.user.findUnique({ where: { email }, include: authUserInclude });
  },
  findByPhone(phone: string) {
    return prisma.user.findUnique({ where: { phone }, include: authUserInclude });
  },
  findById(id: string) {
    return prisma.user.findUnique({ where: { id }, include: authUserInclude });
  },
  createRefreshToken(data: {
    userId: string;
    tokenHash: string;
    expiresAt: Date;
    userAgent?: string | null;
    ip?: string | null;
  }) {
    return prisma.refreshToken.create({ data });
  },
  findRefreshToken(tokenHash: string) {
    return prisma.refreshToken.findUnique({ where: { tokenHash }, include: { user: { include: authUserInclude } } });
  },
  revokeRefreshToken(id: string, replacedByTokenId?: string) {
    return prisma.refreshToken.update({
      where: { id },
      data: { revokedAt: new Date(), ...(replacedByTokenId ? { replacedByTokenId } : {}) },
    });
  },
  revokeAllForUser(userId: string) {
    return prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  },
  updatePassword(userId: string, passwordHash: string) {
    return prisma.user.update({ where: { id: userId }, data: { passwordHash } });
  },
  createPasswordReset(data: { userId: string; tokenHash: string; expiresAt: Date }) {
    return prisma.passwordResetToken.create({ data });
  },
  findPasswordReset(tokenHash: string) {
    return prisma.passwordResetToken.findUnique({ where: { tokenHash } });
  },
  consumePasswordReset(id: string) {
    return prisma.passwordResetToken.update({ where: { id }, data: { usedAt: new Date() } });
  },
  touchLogin(userId: string, phoneVerified = false) {
    return prisma.user.update({
      where: { id: userId },
      data: { lastLoginAt: new Date(), ...(phoneVerified ? { isPhoneVerified: true } : {}) },
    });
  },
  findPermissionsForRoles(roleKeys: string[]) {
    return prisma.role.findMany({
      where: { key: { in: roleKeys } },
      include: { permissions: { include: { permission: true } } },
    });
  },
};
