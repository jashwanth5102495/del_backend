import type { Request, Response } from "express";
import { ok } from "../../common/api-response";
import { requireAuth } from "../../middleware/auth";
import { cartService } from "./cart.service";

export const cartController = {
  async get(req: Request, res: Response) {
    const auth = requireAuth(req);
    return ok(res, await cartService.get(auth.userId, auth.accountType));
  },
  async addItem(req: Request, res: Response) {
    const auth = requireAuth(req);
    return ok(res, await cartService.addItem(auth.userId, auth.accountType, req.body.productId, req.body.quantity));
  },
  async updateItem(req: Request, res: Response) {
    const auth = requireAuth(req);
    return ok(res, await cartService.updateItem(auth.userId, auth.accountType, req.params.id!, req.body.quantity));
  },
  async removeItem(req: Request, res: Response) {
    const auth = requireAuth(req);
    return ok(res, await cartService.removeItem(auth.userId, auth.accountType, req.params.id!));
  },
  async clear(req: Request, res: Response) {
    const auth = requireAuth(req);
    return ok(res, await cartService.clear(auth.userId));
  },
  async applyCoupon(req: Request, res: Response) {
    const auth = requireAuth(req);
    return ok(res, await cartService.applyCoupon(auth.userId, auth.accountType, req.body.code));
  },
  async removeCoupon(req: Request, res: Response) {
    const auth = requireAuth(req);
    return ok(res, await cartService.removeCoupon(auth.userId, auth.accountType));
  },
};
