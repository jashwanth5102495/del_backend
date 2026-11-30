import { Router } from "express";
import { z } from "zod";
import { asyncHandler } from "../../common/async-handler";
import { authenticate, requireAuth } from "../../middleware/auth";
import { requirePermission } from "../../middleware/permissions";
import { validate } from "../../middleware/validate";
import { created, ok } from "../../common/api-response";
import { roleService } from "./role.service";

const roleBody = z.object({
  key: z.string().trim().min(3).max(40),
  name: z.string().trim().min(2).max(80),
  description: z.string().max(300).optional(),
  permissions: z.array(z.string()).default([]),
});

export const roleRouter = Router();
roleRouter.use(authenticate);

roleRouter.get("/permissions", requirePermission("roles:read"), asyncHandler(async (_req, res) => ok(res, await roleService.listPermissions())));
roleRouter.get("/", requirePermission("roles:read"), asyncHandler(async (_req, res) => ok(res, await roleService.list())));
roleRouter.post(
  "/",
  requirePermission("roles:write"),
  validate({ body: roleBody }),
  asyncHandler(async (req, res) => created(res, await roleService.create(req.body, requireAuth(req).userId))),
);
roleRouter.patch(
  "/:id",
  requirePermission("roles:write"),
  validate({
    params: z.object({ id: z.string().uuid() }),
    body: z.object({ name: z.string().min(2).max(80).optional(), description: z.string().max(300).optional(), permissions: z.array(z.string()).optional() }),
  }),
  asyncHandler(async (req, res) => ok(res, await roleService.update(req.params.id!, req.body, requireAuth(req).userId))),
);
roleRouter.delete(
  "/:id",
  requirePermission("roles:write"),
  asyncHandler(async (req, res) => ok(res, await roleService.remove(req.params.id!, requireAuth(req).userId))),
);
