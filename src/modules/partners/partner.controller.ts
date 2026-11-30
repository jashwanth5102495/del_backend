import type { Request, Response } from "express";
import { created, ok, paginated } from "../../common/api-response";
import { buildMeta } from "../../common/pagination";
import { requireAuth, requirePartner } from "../../middleware/auth";
import { partnerService } from "./partner.service";

function pagination(req: Request) {
  const page = Number(req.query.page ?? 1);
  const pageSize = Math.min(Number(req.query.pageSize ?? 20), 100);
  return { page, pageSize };
}

export const partnerController = {
  async list(req: Request, res: Response) {
    const { page, pageSize } = pagination(req);
    const { items, total } = await partnerService.list({
      page,
      pageSize,
      search: typeof req.query.search === "string" ? req.query.search : undefined,
      status: typeof req.query.status === "string" ? req.query.status : undefined,
      onlineOnly: req.query.onlineOnly === "true",
    });
    return paginated(res, items, buildMeta(page, pageSize, total));
  },
  async get(req: Request, res: Response) {
    return ok(res, await partnerService.getById(req.params.id!));
  },
  async verify(req: Request, res: Response) {
    const auth = requireAuth(req);
    return ok(res, await partnerService.verify(req.params.id!, req.body.action, req.body.note, auth.userId));
  },
  async suspend(req: Request, res: Response) {
    const auth = requireAuth(req);
    return ok(res, await partnerService.suspend(req.params.id!, req.body.suspended, auth.userId));
  },
  async reviewDocument(req: Request, res: Response) {
    const auth = requireAuth(req);
    return ok(res, await partnerService.reviewDocument(req.params.documentId!, req.body.action, req.body.note, auth.userId));
  },

  async me(req: Request, res: Response) {
    const auth = requirePartner(req);
    return ok(res, await partnerService.me(auth.userId));
  },
  async onboard(req: Request, res: Response) {
    const auth = requireAuth(req);
    return ok(res, await partnerService.onboard(auth.userId, req.body));
  },
  async availability(req: Request, res: Response) {
    const auth = requirePartner(req);
    return ok(res, await partnerService.setAvailability(auth.userId, req.body.isOnline, req.body.latitude, req.body.longitude));
  },
  async vehicles(req: Request, res: Response) {
    const auth = requirePartner(req);
    return ok(res, await partnerService.listVehicles(auth.userId));
  },
  async addVehicle(req: Request, res: Response) {
    const auth = requirePartner(req);
    return created(res, await partnerService.addVehicle(auth.userId, req.body));
  },
  async updateVehicle(req: Request, res: Response) {
    const auth = requirePartner(req);
    return ok(res, await partnerService.updateVehicle(auth.userId, req.params.vehicleId!, req.body));
  },
  async documents(req: Request, res: Response) {
    const auth = requirePartner(req);
    return ok(res, await partnerService.listDocuments(auth.userId));
  },
  async uploadDocument(req: Request, res: Response) {
    const auth = requirePartner(req);
    return created(res, await partnerService.uploadDocument(auth.userId, req.body));
  },
  async bankAccount(req: Request, res: Response) {
    const auth = requirePartner(req);
    return ok(res, await partnerService.saveBankAccount(auth.userId, req.body));
  },
  async earnings(req: Request, res: Response) {
    const auth = requirePartner(req);
    return ok(res, await partnerService.earnings(auth.userId));
  },
  async requests(req: Request, res: Response) {
    const auth = requirePartner(req);
    return ok(res, await partnerService.openRequests(auth.userId));
  },
  async respondOffer(req: Request, res: Response) {
    const auth = requirePartner(req);
    return ok(res, await partnerService.respondToOffer(auth.userId, req.params.bookingId!, req.body.action, req.body.reason));
  },
  async trips(req: Request, res: Response) {
    const auth = requirePartner(req);
    const filter = req.query.filter === "active" || req.query.filter === "completed" ? req.query.filter : "all";
    const { page, pageSize } = pagination(req);
    const { items, total } = await partnerService.trips(auth.userId, filter, page, pageSize);
    return paginated(res, items, buildMeta(page, pageSize, total));
  },
  async updateTripStatus(req: Request, res: Response) {
    const auth = requirePartner(req);
    return ok(res, await partnerService.updateTripStatus(auth.userId, req.params.id!, req.body.status, req.body.otp, req.body.proofOfDelivery));
  },
  async wallet(req: Request, res: Response) {
    const auth = requirePartner(req);
    return ok(res, await partnerService.wallet(auth.userId));
  },
  async requestPayout(req: Request, res: Response) {
    const auth = requirePartner(req);
    return created(res, await partnerService.requestPayout(auth.userId, req.body.amountPaise, req.body.note));
  },
};
