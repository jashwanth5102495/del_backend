import { prisma } from "../../config/prisma";
import { env } from "../../config/env";
import { AppError } from "../../common/errors";
import { logger } from "../../config/logger";
import { hashPassword, verifyPassword } from "../../utils/password";
import { generateOpaqueToken, hashToken, signAccessToken } from "../../utils/jwt";
import { requestOtp, verifyOtpCode } from "../../utils/otp";
import { recordAudit } from "../../middleware/audit";
import { authRepository, type AuthUserRecord } from "./auth.repository";
import type { AccountType, AuthSession, AuthUser, UserStatus } from "@flp/shared-types";
import type { RegisterInput } from "@flp/shared-validation";

function permissionsOf(user: AuthUserRecord): { roles: string[]; permissions: string[] } {
  const roles = user.roles.map((r) => r.role.key);
  const permissions = [...new Set(user.roles.flatMap((r) => r.role.permissions.map((p) => p.permission.key)))];
  return { roles, permissions };
}

export function toAuthUser(user: AuthUserRecord): AuthUser {
  const { roles, permissions } = permissionsOf(user);
  return {
    id: user.id,
    fullName: user.fullName,
    email: user.email,
    phone: user.phone,
    accountType: user.accountType as AccountType,
    status: user.status as UserStatus,
    roles,
    permissions,
    avatarUrl: user.avatarUrl,
  };
}

async function issueSession(
  user: AuthUserRecord,
  meta: { userAgent?: string | null; ip?: string | null },
): Promise<AuthSession> {
  const { roles, permissions } = permissionsOf(user);
  const partnerId = user.partnerProfile?.id ?? null;
  const { token, expiresInSeconds } = signAccessToken({
    userId: user.id,
    accountType: user.accountType as AccountType,
    roles,
    permissions,
    partnerId,
  });

  const refreshToken = generateOpaqueToken(40);
  const expiresAt = new Date(Date.now() + env.JWT_REFRESH_TTL_DAYS * 24 * 60 * 60 * 1000);
  await authRepository.createRefreshToken({
    userId: user.id,
    tokenHash: hashToken(refreshToken),
    expiresAt,
    userAgent: meta.userAgent ?? null,
    ip: meta.ip ?? null,
  });

  return {
    accessToken: token,
    refreshToken,
    expiresIn: expiresInSeconds,
    user: toAuthUser(user),
  };
}

export const authService = {
  async login(input: { email: string; password: string }, meta: { userAgent?: string; ip?: string }) {
    // Staff accounts may sign in with a short ID (e.g. "admin") instead of a full email address.
    const identifier = input.email.trim().toLowerCase();
    const email = identifier.includes("@") ? identifier : `${identifier}@foodlogistics.local`;
    const user = await authRepository.findByEmail(email);
    // Constant-ish time: always compare against a hash to avoid user enumeration timing.
    const valid = await verifyPassword(input.password, user?.passwordHash);
    if (!user || !valid || user.deletedAt) throw AppError.unauthorized("Invalid email or password");
    if (user.status !== "ACTIVE") throw AppError.forbidden(`Your account is ${user.status.toLowerCase()}. Contact support.`);

    await authRepository.touchLogin(user.id);
    await recordAudit({ action: "auth.login", entityType: "User", entityId: user.id, userId: user.id, userEmail: user.email ?? undefined });
    return issueSession(user, meta);
  },

  async requestOtp(phone: string, purpose: "LOGIN" | "REGISTER", countryCode?: string) {
    if (purpose === "LOGIN") {
      const user = await authRepository.findByPhone(phone);
      if (!user) throw AppError.notFound("Account with this mobile number");
      if (user.status !== "ACTIVE") throw AppError.forbidden(`Your account is ${user.status.toLowerCase()}`);
    }
    return requestOtp(phone, purpose, countryCode);
  },

  async verifyOtp(phone: string, otp: string, purpose: "LOGIN" | "REGISTER", meta: { userAgent?: string; ip?: string }) {
    await verifyOtpCode(phone, purpose, otp);
    const user = await authRepository.findByPhone(phone);
    if (!user) throw AppError.notFound("Account with this mobile number");
    if (user.status !== "ACTIVE") throw AppError.forbidden(`Your account is ${user.status.toLowerCase()}`);
    await authRepository.touchLogin(user.id, true);
    await recordAudit({ action: "auth.otp_login", entityType: "User", entityId: user.id, userId: user.id });
    return issueSession(user, meta);
  },

  async register(input: RegisterInput, meta: { userAgent?: string; ip?: string }) {
    await verifyOtpCode(input.phone, "REGISTER", input.otp);

    const [existingPhone, existingEmail] = await Promise.all([
      authRepository.findByPhone(input.phone),
      input.email ? prisma.user.findUnique({ where: { email: input.email } }) : Promise.resolve(null),
    ]);
    if (existingPhone) throw AppError.conflict("An account with this mobile number already exists");
    if (existingEmail) throw AppError.conflict("An account with this email already exists");

    const userId = await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          fullName: input.fullName,
          phone: input.phone,
          email: input.email ?? null,
          accountType: input.accountType,
          status: "ACTIVE",
          isPhoneVerified: true,
          isEmailVerified: false,
          customerProfile: { create: {} },
        },
      });

      if (input.accountType !== "INDIVIDUAL") {
        await tx.business.create({
          data: {
            ownerUserId: user.id,
            legalName: input.businessName ?? input.fullName,
            gstin: input.gstin ?? null,
            businessType: input.businessType ?? "OTHER",
            contactPhone: input.phone,
            contactEmail: input.email ?? null,
            verificationStatus: "PENDING",
            members: { create: { userId: user.id, role: "OWNER", acceptedAt: new Date() } },
          },
        });
      }
      return user.id;
    });

    const user = await authRepository.findById(userId);
    if (!user) throw AppError.internal("Account creation failed");
    await recordAudit({ action: "auth.register", entityType: "User", entityId: user.id, after: { accountType: input.accountType } });
    logger.info({ userId: user.id, accountType: input.accountType }, "account registered");
    return issueSession(user, meta);
  },

  async refresh(refreshToken: string, meta: { userAgent?: string; ip?: string }) {
    const stored = await authRepository.findRefreshToken(hashToken(refreshToken));
    if (!stored) throw AppError.unauthorized("Invalid session. Please sign in again.");
    if (stored.revokedAt) {
      // Token reuse after rotation: revoke the whole family.
      await authRepository.revokeAllForUser(stored.userId);
      logger.warn({ userId: stored.userId }, "refresh token reuse detected; all sessions revoked");
      throw AppError.unauthorized("This session is no longer valid. Please sign in again.");
    }
    if (stored.expiresAt < new Date()) throw AppError.unauthorized("Your session has expired. Please sign in again.");
    if (stored.user.status !== "ACTIVE" || stored.user.deletedAt) throw AppError.forbidden("Account is not active");

    const session = await issueSession(stored.user, meta);
    const replacement = await authRepository.findRefreshToken(hashToken(session.refreshToken));
    await authRepository.revokeRefreshToken(stored.id, replacement?.id);
    return session;
  },

  async logout(refreshToken: string | undefined, userId?: string) {
    if (refreshToken) {
      const stored = await authRepository.findRefreshToken(hashToken(refreshToken));
      if (stored) await authRepository.revokeRefreshToken(stored.id);
    } else if (userId) {
      await authRepository.revokeAllForUser(userId);
    }
    return { success: true };
  },

  async forgotPassword(email: string) {
    const user = await authRepository.findByEmail(email);
    // Always report success to avoid leaking which emails exist.
    if (!user) return { sent: true, devToken: undefined as string | undefined };

    const token = generateOpaqueToken(32);
    await authRepository.createPasswordReset({
      userId: user.id,
      tokenHash: hashToken(token),
      expiresAt: new Date(Date.now() + env.PASSWORD_RESET_TTL_MINUTES * 60 * 1000),
    });
    logger.info({ userId: user.id }, "password reset requested (email delivery integration required)");
    return {
      sent: true,
      ...(env.OTP_DEBUG_RETURN && env.NODE_ENV !== "production" ? { devToken: token } : {}),
    };
  },

  async resetPassword(token: string, password: string) {
    const record = await authRepository.findPasswordReset(hashToken(token));
    if (!record || record.usedAt || record.expiresAt < new Date()) {
      throw AppError.badRequest("This reset link is invalid or has expired");
    }
    const passwordHash = await hashPassword(password);
    await prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: record.userId }, data: { passwordHash } });
      await tx.passwordResetToken.update({ where: { id: record.id }, data: { usedAt: new Date() } });
      await tx.refreshToken.updateMany({ where: { userId: record.userId, revokedAt: null }, data: { revokedAt: new Date() } });
    });
    await recordAudit({ action: "auth.password_reset", entityType: "User", entityId: record.userId });
    return { success: true };
  },

  async changePassword(userId: string, currentPassword: string, newPassword: string) {
    const user = await authRepository.findById(userId);
    if (!user) throw AppError.notFound("User");
    const valid = await verifyPassword(currentPassword, user.passwordHash);
    if (!valid) throw AppError.badRequest("Your current password is incorrect");
    const passwordHash = await hashPassword(newPassword);
    await authRepository.updatePassword(userId, passwordHash);
    await authRepository.revokeAllForUser(userId);
    await recordAudit({ action: "auth.password_change", entityType: "User", entityId: userId });
    return { success: true };
  },

  async me(userId: string): Promise<AuthUser> {
    const user = await authRepository.findById(userId);
    if (!user) throw AppError.notFound("User");
    return toAuthUser(user);
  },
};
