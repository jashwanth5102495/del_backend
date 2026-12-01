import type { Request, Response } from "express";
import { created, ok, paginated } from "../../common/api-response";
import { buildMeta } from "../../common/pagination";
import { requireAuth } from "../../middleware/auth";
import { partnerApplicationService } from "./partner-application.service";

function pagination(req: Request) {
  const page = Math.max(1, Number(req.query.page ?? 1));
  const pageSize = Math.min(Number(req.query.pageSize ?? 20), 100);
  return { page, pageSize };
}

export const partnerApplicationController = {
  async pendingCount(_req: Request, res: Response) {
    return ok(res, await partnerApplicationService.pendingCount());
  },

  async create(req: Request, res: Response) {
    return created(res, await partnerApplicationService.create(req.body));
  },

  async list(req: Request, res: Response) {
    const { page, pageSize } = pagination(req);
    const { items, total } = await partnerApplicationService.list({
      page,
      pageSize,
      search: typeof req.query.search === "string" ? req.query.search : undefined,
      status: typeof req.query.status === "string" && req.query.status.length > 0 ? req.query.status : undefined,
    });
    return paginated(res, items, buildMeta(page, pageSize, total));
  },

  async get(req: Request, res: Response) {
    return ok(res, await partnerApplicationService.getById(req.params.id!));
  },

  async setStatus(req: Request, res: Response) {
    const auth = requireAuth(req);
    return ok(res, await partnerApplicationService.setStatus(req.params.id!, req.body.status, req.body.note, auth.userId));
  },
};
