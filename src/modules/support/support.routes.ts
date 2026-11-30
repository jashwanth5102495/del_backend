import { Router } from "express";
import { z } from "zod";
import { asyncHandler } from "../../common/async-handler";
import { authenticate, requireAuth } from "../../middleware/auth";
import { requirePermission } from "../../middleware/permissions";
import { validate } from "../../middleware/validate";
import { idParamSchema, supportTicketSchema } from "@flp/shared-validation";
import { created, ok, paginated } from "../../common/api-response";
import { buildMeta } from "../../common/pagination";
import { prisma } from "../../config/prisma";
import { AppError } from "../../common/errors";
import { ticketNumber } from "../../common/ids";
import { notifyUser } from "../notifications/notification.service";

async function loadTicket(id: string, userId: string, isStaff: boolean) {
  const ticket = await prisma.supportTicket.findUnique({
    where: { id },
    include: { messages: { include: { sender: { select: { id: true, fullName: true } } }, orderBy: { createdAt: "asc" } }, user: { select: { id: true, fullName: true, phone: true } } },
  });
  if (!ticket) throw AppError.notFound("Support ticket");
  if (!isStaff && ticket.userId !== userId) throw AppError.forbidden();
  return ticket;
}

export const supportRouter = Router();
supportRouter.use(authenticate);

supportRouter.post(
  "/",
  validate({ body: supportTicketSchema }),
  asyncHandler(async (req, res) => {
    const auth = requireAuth(req);
    const ticket = await prisma.supportTicket.create({
      data: {
        ticketNumber: ticketNumber(),
        userId: auth.userId,
        subject: req.body.subject,
        description: req.body.description,
        category: req.body.category,
        priority: req.body.priority,
        relatedOrderId: req.body.relatedOrderId ?? null,
        relatedBookingId: req.body.relatedBookingId ?? null,
      },
    });
    return created(res, ticket);
  }),
);

supportRouter.get("/", asyncHandler(async (req, res) => {
  const auth = requireAuth(req);
  const isStaff = auth.permissions.includes("support:read");
  const page = Number(req.query.page ?? 1);
  const pageSize = Math.min(Number(req.query.pageSize ?? 20), 100);
  const where = {
    ...(isStaff ? {} : { userId: auth.userId }),
    ...(typeof req.query.status === "string" ? { status: req.query.status as never } : {}),
    ...(typeof req.query.priority === "string" ? { priority: req.query.priority as never } : {}),
  };
  const [items, total] = await Promise.all([
    prisma.supportTicket.findMany({
      where,
      include: { user: { select: { fullName: true } }, _count: { select: { messages: true } } },
      orderBy: [{ status: "asc" }, { createdAt: "desc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.supportTicket.count({ where }),
  ]);
  return paginated(res, items, buildMeta(page, pageSize, total));
}));

supportRouter.get("/:id", validate({ params: idParamSchema }), asyncHandler(async (req, res) => {
  const auth = requireAuth(req);
  return ok(res, await loadTicket(req.params.id!, auth.userId, auth.permissions.includes("support:read")));
}));

supportRouter.post(
  "/:id/messages",
  validate({ params: idParamSchema, body: z.object({ message: z.string().trim().min(1).max(4000), isInternal: z.boolean().default(false) }) }),
  asyncHandler(async (req, res) => {
    const auth = requireAuth(req);
    const isStaff = auth.permissions.includes("support:write");
    const ticket = await loadTicket(req.params.id!, auth.userId, isStaff);
    const message = await prisma.supportMessage.create({
      data: { ticketId: ticket.id, senderUserId: auth.userId, message: req.body.message, isInternal: isStaff && req.body.isInternal },
    });
    if (isStaff) {
      await prisma.supportTicket.update({ where: { id: ticket.id }, data: { status: "IN_PROGRESS" } });
      await notifyUser({ userId: ticket.userId, title: "Support replied", body: `New reply on ticket ${ticket.ticketNumber}.`, type: "SUPPORT", data: { ticketId: ticket.id }, push: true });
    }
    return created(res, message);
  }),
);

supportRouter.patch(
  "/:id",
  requirePermission("support:write"),
  validate({
    params: idParamSchema,
    body: z.object({
      status: z.enum(["OPEN", "IN_PROGRESS", "RESOLVED", "CLOSED"]).optional(),
      priority: z.enum(["LOW", "MEDIUM", "HIGH", "URGENT"]).optional(),
      assignedToUserId: z.string().uuid().nullable().optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const ticket = await prisma.supportTicket.update({
      where: { id: req.params.id! },
      data: {
        ...(req.body.status ? { status: req.body.status, ...(req.body.status === "CLOSED" ? { closedAt: new Date() } : {}) } : {}),
        ...(req.body.priority ? { priority: req.body.priority } : {}),
        ...(req.body.assignedToUserId !== undefined ? { assignedToUserId: req.body.assignedToUserId } : {}),
      },
    });
    return ok(res, ticket);
  }),
);
