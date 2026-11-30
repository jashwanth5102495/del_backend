import { Router } from "express";
import { z } from "zod";
import { asyncHandler } from "../../common/async-handler";
import { authenticate, requireAuth } from "../../middleware/auth";
import { requirePermission } from "../../middleware/permissions";
import { validate } from "../../middleware/validate";
import { pricingConfigSchema } from "@flp/shared-validation";
import { ok, paginated } from "../../common/api-response";
import { buildMeta } from "../../common/pagination";
import { settingsService } from "./settings.service";
import { prisma } from "../../config/prisma";
import { toCsv } from "../../common/csv";

export const settingsRouter = Router();
settingsRouter.use(authenticate);

settingsRouter.get("/", requirePermission("settings:read"), asyncHandler(async (_req, res) =>
  ok(res, { config: await settingsService.getConfig(), settings: await settingsService.list() }),
));

settingsRouter.put(
  "/",
  requirePermission("settings:write"),
  validate({ body: pricingConfigSchema.partial() }),
  asyncHandler(async (req, res) => ok(res, await settingsService.updateConfig(req.body, requireAuth(req).userId))),
);

settingsRouter.put(
  "/:key",
  requirePermission("settings:write"),
  validate({ body: z.object({ value: z.unknown() }) }),
  asyncHandler(async (req, res) => ok(res, await settingsService.upsert(req.params.key!, req.body.value, requireAuth(req).userId))),
);

settingsRouter.get(
  "/audit-logs",
  requirePermission("audit:read"),
  asyncHandler(async (req, res) => {
    const page = Number(req.query.page ?? 1);
    const pageSize = Math.min(Number(req.query.pageSize ?? 20), 100);
    const where = {
      ...(typeof req.query.entityType === "string" ? { entityType: req.query.entityType } : {}),
      ...(typeof req.query.action === "string" ? { action: { contains: req.query.action } } : {}),
    };
    const [items, total] = await Promise.all([
      prisma.auditLog.findMany({
        where,
        include: { user: { select: { fullName: true, email: true } } },
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.auditLog.count({ where }),
    ]);
    return paginated(res, items, buildMeta(page, pageSize, total));
  }),
);

settingsRouter.get(
  "/audit-logs/export",
  requirePermission("audit:read"),
  asyncHandler(async (_req, res) => {
    const logs = await prisma.auditLog.findMany({ include: { user: { select: { email: true } } }, orderBy: { createdAt: "desc" }, take: 5000 });
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="audit-logs.csv"');
    return res.send(
      toCsv(
        logs.map((log) => ({
          createdAt: log.createdAt.toISOString(),
          action: log.action,
          entityType: log.entityType,
          entityId: log.entityId ?? "",
          actor: log.user?.email ?? log.userEmail ?? "",
          ip: log.ip ?? "",
          requestId: log.requestId ?? "",
        })),
      ),
    );
  }),
);
