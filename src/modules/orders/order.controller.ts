import type { Request, Response } from "express";
import { created, ok, paginated } from "../../common/api-response";
import { buildMeta } from "../../common/pagination";
import { requireAuth } from "../../middleware/auth";
import { orderService } from "./order.service";
import type { AccountType, OrderStatus } from "@flp/shared-types";

export const orderController = {
  async checkout(req: Request, res: Response) {
    const auth = requireAuth(req);
    return created(res, await orderService.checkout(auth.userId, auth.accountType as AccountType, req.body));
  },
  async list(req: Request, res: Response) {
    const auth = requireAuth(req);
    const isStaff = auth.roles.some((r) => !["CUSTOMER", "PARTNER"].includes(r)) && auth.permissions.includes("orders:read");
    const page = Number(req.query.page ?? 1);
    const pageSize = Math.min(Number(req.query.pageSize ?? 20), 100);
    const { items, total } = await orderService.list({
      userId: auth.userId,
      accountType: auth.accountType,
      isStaff,
      filters: {
        status: typeof req.query.status === "string" ? req.query.status : undefined,
        orderType: typeof req.query.orderType === "string" ? req.query.orderType : undefined,
        paymentStatus: typeof req.query.paymentStatus === "string" ? req.query.paymentStatus : undefined,
        search: typeof req.query.search === "string" ? req.query.search : undefined,
        page,
        pageSize,
        from: typeof req.query.from === "string" ? new Date(req.query.from) : undefined,
        to: typeof req.query.to === "string" ? new Date(req.query.to) : undefined,
      },
    });
    return paginated(res, items, buildMeta(page, pageSize, total));
  },
  async get(req: Request, res: Response) {
    const auth = requireAuth(req);
    const isStaff = auth.permissions.includes("orders:read");
    return ok(res, await orderService.getById(req.params.id!, { userId: auth.userId, isStaff }));
  },
  async updateStatus(req: Request, res: Response) {
    const auth = requireAuth(req);
    return ok(res, await orderService.updateStatus(req.params.id!, req.body.status as OrderStatus, auth.userId, req.body.note));
  },
  async cancel(req: Request, res: Response) {
    const auth = requireAuth(req);
    const isStaff = auth.permissions.includes("orders:write");
    return ok(res, await orderService.cancel(req.params.id!, auth.userId, isStaff, req.body.reason ?? "Cancelled"));
  },
};
