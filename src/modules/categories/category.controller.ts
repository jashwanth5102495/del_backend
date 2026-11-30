import type { Request, Response } from "express";
import { created, ok } from "../../common/api-response";
import { categoryService } from "./category.service";
import { requireAuth } from "../../middleware/auth";

export const categoryController = {
  async list(req: Request, res: Response) {
    const includeInactive = req.auth?.permissions.includes("categories:write") && req.query.includeInactive === "true";
    return ok(res, await categoryService.list(!includeInactive));
  },
  async get(req: Request, res: Response) {
    return ok(res, await categoryService.get(req.params.id!));
  },
  async create(req: Request, res: Response) {
    const auth = requireAuth(req);
    return created(res, await categoryService.create(req.body, auth.userId));
  },
  async update(req: Request, res: Response) {
    const auth = requireAuth(req);
    return ok(res, await categoryService.update(req.params.id!, req.body, auth.userId));
  },
  async remove(req: Request, res: Response) {
    const auth = requireAuth(req);
    return ok(res, await categoryService.remove(req.params.id!, auth.userId));
  },
};
