import type { Request, Response } from "express";
import { ok, paginated } from "../../common/api-response";
import { buildMeta } from "../../common/pagination";
import { requireAuth } from "../../middleware/auth";
import { dispatchService } from "./dispatch.service";
import { z } from "zod";

export const dispatchController = {
  async queue(req: Request, res: Response) {
    const page = Number(req.query.page ?? 1);
    const pageSize = Math.min(Number(req.query.pageSize ?? 20), 100);
    const { items, total } = await dispatchService.queue(page, pageSize);
    return paginated(res, items, buildMeta(page, pageSize, total));
  },
  async availablePartners(req: Request, res: Response) {
    const categoryId = typeof req.query.categoryId === "string" ? req.query.categoryId : undefined;
    return ok(res, await dispatchService.availablePartners(categoryId));
  },
  async autoAssign(req: Request, res: Response) {
    requireAuth(req);
    const offer = await dispatchService.offerToNextPartner(req.params.bookingId!);
    return ok(res, {
      offered: !!offer,
      offerId: offer?.id ?? null,
      expiresAt: offer?.expiresAt?.toISOString() ?? null,
    });
  },
  async expire(req: Request, res: Response) {
    requireAuth(req);
    return ok(res, { expired: await dispatchService.expireOffers() });
  },
};

export const autoAssignParams = z.object({ bookingId: z.string().uuid() });
export const dispatchManualAssignBody = z.object({
  partnerId: z.string().uuid(),
  vehicleId: z.string().uuid(),
  note: z.string().max(300).optional(),
});
