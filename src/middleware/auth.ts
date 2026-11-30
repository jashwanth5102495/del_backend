import type { NextFunction, Request, Response } from "express";
import { prisma } from "../config/prisma";
import { verifyAccessToken } from "../utils/jwt";
import { AppError } from "../common/errors";
import type { AccountType } from "@flp/shared-types";

export interface AuthContext {
  userId: string;
  accountType: AccountType;
  roles: string[];
  permissions: string[];
  partnerId: string | null;
  email: string | null;
  fullName: string;
  status: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

function extractToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (header?.startsWith("Bearer ")) return header.slice(7).trim();
  const queryToken = req.query.access_token;
  if (typeof queryToken === "string" && queryToken.length > 0) return queryToken;
  return null;
}

/**
 * Verifies the access token, then rehydrates roles/permissions from the database
 * so a revoked or suspended account cannot keep using an old token's claims.
 */
export async function authenticate(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const token = extractToken(req);
    if (!token) throw AppError.unauthorized();
    const claims = verifyAccessToken(token);

    const user = await prisma.user.findUnique({
      where: { id: claims.sub },
      include: {
        roles: { include: { role: { include: { permissions: { include: { permission: true } } } } } },
        partnerProfile: { select: { id: true, status: true } },
      },
    });

    if (!user || user.deletedAt) throw AppError.unauthorized("Account not found");
    if (user.status !== "ACTIVE") throw AppError.forbidden(`Account is ${user.status.toLowerCase()}`);

    const roles = user.roles.map((r) => r.role.key);
    const permissions = [
      ...new Set(user.roles.flatMap((r) => r.role.permissions.map((p) => p.permission.key))),
    ];

    req.auth = {
      userId: user.id,
      accountType: user.accountType,
      roles,
      permissions,
      partnerId: user.partnerProfile?.id ?? null,
      email: user.email,
      fullName: user.fullName,
      status: user.status,
    };
    next();
  } catch (error) {
    next(error);
  }
}

export async function optionalAuthenticate(req: Request, _res: Response, next: NextFunction): Promise<void> {
  if (!extractToken(req)) return next();
  return authenticate(req, _res, next);
}

export function requireAuth(req: Request): AuthContext {
  if (!req.auth) throw AppError.unauthorized();
  return req.auth;
}

export function requireAccountTypes(...types: AccountType[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    try {
      const auth = requireAuth(req);
      if (!types.includes(auth.accountType)) throw AppError.forbidden("This feature is not available for your account type");
      next();
    } catch (error) {
      next(error);
    }
  };
}

export function requirePartner(req: Request): AuthContext & { partnerId: string } {
  const auth = requireAuth(req);
  if (!auth.partnerId) throw AppError.forbidden("Partner profile required");
  return auth as AuthContext & { partnerId: string };
}
