import { Router } from "express";
import { z } from "zod";
import { asyncHandler } from "../../common/async-handler";
import { authenticate, requireAuth } from "../../middleware/auth";
import { requirePermission } from "../../middleware/permissions";
import { validate } from "../../middleware/validate";
import { ok, paginated } from "../../common/api-response";
import { buildMeta } from "../../common/pagination";
import { prisma } from "../../config/prisma";
import { listNotifications, notifyMany, toDto } from "./notification.service";

export const notificationRouter = Router();
notificationRouter.use(authenticate);

notificationRouter.get("/", asyncHandler(async (req, res) => {
  const auth = requireAuth(req);
  const page = Number(req.query.page ?? 1);
  const pageSize = Math.min(Number(req.query.pageSize ?? 20), 100);
  const { items, total } = await listNotifications(auth.userId, page, pageSize);
  return paginated(res, items, buildMeta(page, pageSize, total));
}));

notificationRouter.post("/read-all", asyncHandler(async (req, res) => {
  const auth = requireAuth(req);
  await prisma.notification.updateMany({ where: { userId: auth.userId, isRead: false }, data: { isRead: true, readAt: new Date() } });
  return ok(res, { success: true });
}));

notificationRouter.post("/:id/read", asyncHandler(async (req, res) => {
  const auth = requireAuth(req);
  await prisma.notification.updateMany({ where: { id: req.params.id!, userId: auth.userId }, data: { isRead: true, readAt: new Date() } });
  return ok(res, { success: true });
}));

notificationRouter.post(
  "/device-token",
  validate({ body: z.object({ token: z.string().min(20).max(4096), platform: z.enum(["android", "ios", "web"]) }) }),
  asyncHandler(async (req, res) => {
    const auth = requireAuth(req);
    await prisma.deviceToken.upsert({
      where: { token: req.body.token },
      create: { userId: auth.userId, token: req.body.token, platform: req.body.platform },
      update: { userId: auth.userId, platform: req.body.platform, lastUsedAt: new Date() },
    });
    return ok(res, { registered: true });
  }),
);

notificationRouter.delete(
  "/device-token",
  validate({ body: z.object({ token: z.string().min(20) }) }),
  asyncHandler(async (req, res) => {
    const auth = requireAuth(req);
    await prisma.deviceToken.deleteMany({ where: { token: req.body.token, userId: auth.userId } });
    return ok(res, { removed: true });
  }),
);

notificationRouter.post(
  "/broadcast",
  requirePermission("notifications:write"),
  validate({
    body: z.object({
      title: z.string().trim().min(2).max(120),
      body: z.string().trim().min(2).max(600),
      audience: z.enum(["ALL", "CUSTOMERS", "PARTNERS", "BUSINESS"]).default("ALL"),
    }),
  }),
  asyncHandler(async (req, res) => {
    const audience = req.body.audience as "ALL" | "CUSTOMERS" | "PARTNERS" | "BUSINESS";
    const users = await prisma.user.findMany({
      where: {
        deletedAt: null,
        status: "ACTIVE",
        ...(audience === "PARTNERS" ? { partnerProfile: { isNot: null } } : {}),
        ...(audience === "BUSINESS" ? { accountType: { in: ["BUSINESS", "FACTORY"] } } : {}),
        ...(audience === "CUSTOMERS" ? { accountType: "INDIVIDUAL" } : {}),
        ...(audience === "ALL" ? {} : {}),
      },
      select: { id: true },
      take: 5000,
    });
    await notifyMany(users.map((u) => u.id), { title: req.body.title, body: req.body.body, type: "BROADCAST", push: true });
    return ok(res, { recipients: users.length });
  }),
);

export { toDto };
