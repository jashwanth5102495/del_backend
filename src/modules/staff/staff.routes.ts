import { Router } from "express";
import { z } from "zod";
import { asyncHandler } from "../../common/async-handler";
import { authenticate, requireAuth } from "../../middleware/auth";
import { requirePermission } from "../../middleware/permissions";
import { validate } from "../../middleware/validate";
import { created, ok, paginated } from "../../common/api-response";
import { buildMeta } from "../../common/pagination";
import { idParamSchema, staffCreateSchema, staffUpdateSchema } from "@flp/shared-validation";
import { staffService } from "./staff.service";

export const staffRouter = Router();
staffRouter.use(authenticate, requirePermission("staff:read"));

staffRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    const page = Number(req.query.page ?? 1);
    const pageSize = Math.min(Number(req.query.pageSize ?? 20), 100);
    const { items, total } = await staffService.list({
      page,
      pageSize,
      search: typeof req.query.search === "string" ? req.query.search : undefined,
    });
    return paginated(res, items, buildMeta(page, pageSize, total));
  }),
);
staffRouter.post(
  "/",
  requirePermission("staff:write"),
  validate({ body: staffCreateSchema }),
  asyncHandler(async (req, res) => created(res, await staffService.create(req.body, requireAuth(req).userId))),
);
staffRouter.patch(
  "/:id",
  requirePermission("staff:write"),
  validate({ params: idParamSchema, body: staffUpdateSchema }),
  asyncHandler(async (req, res) => ok(res, await staffService.update(req.params.id!, req.body, requireAuth(req).userId))),
);
staffRouter.get(
  "/:id/activity",
  requirePermission("audit:read"),
  validate({ params: idParamSchema }),
  asyncHandler(async (req, res) => ok(res, await staffService.activity(req.params.id!))),
);
