import type { Request, Response } from "express";
import { created, ok, paginated } from "../../common/api-response";
import { buildMeta } from "../../common/pagination";
import { requireAuth } from "../../middleware/auth";
import { productService } from "./product.service";

export const productController = {
  async list(req: Request, res: Response) {
    const page = Number(req.query.page ?? 1);
    const pageSize = Math.min(Number(req.query.pageSize ?? 20), 100);
    const isStaff = !!req.auth?.permissions.includes("products:read");
    const { items, total } = await productService.list({
      page,
      pageSize,
      search: typeof req.query.search === "string" ? req.query.search : undefined,
      categoryId: typeof req.query.categoryId === "string" ? req.query.categoryId : undefined,
      status: typeof req.query.status === "string" ? req.query.status : undefined,
      viewer: req.auth?.accountType ?? null,
      isStaff,
      sortBy: typeof req.query.sortBy === "string" ? req.query.sortBy : undefined,
      sortOrder: req.query.sortOrder === "asc" ? "asc" : "desc",
    });
    return paginated(res, items, buildMeta(page, pageSize, total));
  },
  async get(req: Request, res: Response) {
    const isStaff = !!req.auth?.permissions.includes("products:read");
    return ok(res, await productService.get(req.params.id!, req.auth?.accountType ?? null, isStaff));
  },
  async create(req: Request, res: Response) {
    const auth = requireAuth(req);
    return created(res, await productService.create(req.body, auth.userId));
  },
  async update(req: Request, res: Response) {
    const auth = requireAuth(req);
    return ok(res, await productService.update(req.params.id!, req.body, auth.userId));
  },
  async archive(req: Request, res: Response) {
    const auth = requireAuth(req);
    return ok(res, await productService.archive(req.params.id!, auth.userId));
  },
  async updatePrice(req: Request, res: Response) {
    const auth = requireAuth(req);
    return ok(res, await productService.updatePrice(req.params.id!, req.params.priceId!, req.body, auth.userId));
  },
};
