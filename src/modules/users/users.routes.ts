import { Router } from "express";
import { z } from "zod";
import { asyncHandler } from "../../common/async-handler";
import { authenticate, requireAuth } from "../../middleware/auth";
import { requirePermission } from "../../middleware/permissions";
import { validate } from "../../middleware/validate";
import { ok } from "../../common/api-response";
import { prisma } from "../../config/prisma";
import { AppError } from "../../common/errors";
import { authService } from "../auth/auth.service";

export const usersRouter = Router();
usersRouter.use(authenticate);

usersRouter.get("/me", asyncHandler(async (req, res) => ok(res, await authService.me(requireAuth(req).userId))));

usersRouter.patch(
  "/me",
  validate({
    body: z.object({
      fullName: z.string().trim().min(2).max(80).optional(),
      email: z.string().email().nullable().optional(),
      avatarUrl: z.string().url().nullable().optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const auth = requireAuth(req);
    if (req.body.email) {
      const existing = await prisma.user.findUnique({ where: { email: req.body.email } });
      if (existing && existing.id !== auth.userId) throw AppError.conflict("This email is already in use");
    }
    const user = await prisma.user.update({
      where: { id: auth.userId },
      data: {
        ...(req.body.fullName ? { fullName: req.body.fullName } : {}),
        ...(req.body.email !== undefined ? { email: req.body.email } : {}),
        ...(req.body.avatarUrl !== undefined ? { avatarUrl: req.body.avatarUrl } : {}),
      },
    });
    return ok(res, { id: user.id, fullName: user.fullName, email: user.email, avatarUrl: user.avatarUrl });
  }),
);

usersRouter.get(
  "/:id",
  requirePermission("customers:read"),
  asyncHandler(async (req, res) => {
    const user = await prisma.user.findUnique({
      where: { id: req.params.id! },
      select: {
        id: true,
        fullName: true,
        email: true,
        phone: true,
        accountType: true,
        status: true,
        createdAt: true,
        roles: { include: { role: { select: { key: true, name: true } } } },
      },
    });
    if (!user) throw AppError.notFound("User");
    return ok(res, user);
  }),
);
