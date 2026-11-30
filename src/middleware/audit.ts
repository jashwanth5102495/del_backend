import type { Request } from "express";
import { prisma } from "../config/prisma";
import { logger } from "../config/logger";

export interface AuditInput {
  action: string;
  entityType: string;
  entityId?: string | null;
  before?: unknown;
  after?: unknown;
  userId?: string | null;
  userEmail?: string | null;
  request?: Request;
}

/**
 * Writes an immutable audit record. Never throws into the caller: a logging
 * failure must not roll back a successful business operation.
 */
export async function recordAudit(input: AuditInput): Promise<void> {
  try {
    await prisma.auditLog.create({
      data: {
        action: input.action,
        entityType: input.entityType,
        entityId: input.entityId ?? null,
        before: (input.before ?? null) as never,
        after: (input.after ?? null) as never,
        userId: input.userId ?? input.request?.auth?.userId ?? null,
        userEmail: input.userEmail ?? input.request?.auth?.email ?? null,
        ip: input.request?.ip,
        userAgent: input.request?.header("user-agent")?.slice(0, 500),
        requestId: input.request?.requestId,
      },
    });
  } catch (error) {
    logger.warn({ err: error, action: input.action }, "failed to write audit log");
  }
}
