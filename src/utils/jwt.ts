import crypto from "node:crypto";
import jwt, { type JwtPayload, type SignOptions } from "jsonwebtoken";
import { env } from "../config/env";
import { AppError } from "../common/errors";
import type { AccountType } from "@flp/shared-types";

export interface AccessTokenClaims extends JwtPayload {
  sub: string;
  accountType: AccountType;
  roles: string[];
  permissions: string[];
  partnerId?: string | null;
}

export function signAccessToken(input: {
  userId: string;
  accountType: AccountType;
  roles: string[];
  permissions: string[];
  partnerId?: string | null;
}): { token: string; expiresInSeconds: number } {
  const options: SignOptions = {
    expiresIn: env.JWT_ACCESS_TTL as SignOptions["expiresIn"],
    issuer: "food-logistics-platform",
    audience: "flp-clients",
  };
  const token = jwt.sign(
    {
      accountType: input.accountType,
      roles: input.roles,
      permissions: input.permissions,
      partnerId: input.partnerId ?? null,
    },
    env.JWT_ACCESS_SECRET,
    { ...options, subject: input.userId },
  );
  const decoded = jwt.decode(token) as JwtPayload | null;
  const expiresInSeconds = decoded?.exp ? Math.max(0, decoded.exp - Math.floor(Date.now() / 1000)) : 900;
  return { token, expiresInSeconds };
}

export function verifyAccessToken(token: string): AccessTokenClaims {
  try {
    return jwt.verify(token, env.JWT_ACCESS_SECRET, {
      issuer: "food-logistics-platform",
      audience: "flp-clients",
    }) as AccessTokenClaims;
  } catch (error) {
    if (error instanceof jwt.TokenExpiredError) throw AppError.unauthorized("Your session has expired");
    throw AppError.unauthorized("Invalid access token");
  }
}

export function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export function generateOpaqueToken(bytes = 40): string {
  return crypto.randomBytes(bytes).toString("hex");
}

export function timingSafeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}
