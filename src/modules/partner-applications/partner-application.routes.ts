import { Router } from "express";
import { z } from "zod";
import { asyncHandler } from "../../common/async-handler";
import { authenticate, requireAuth } from "../../middleware/auth";
import { requirePermission } from "../../middleware/permissions";
import { validate } from "../../middleware/validate";
import { idParamSchema } from "@flp/shared-validation";
import { ok } from "../../common/api-response";
import { partnerApplicationController } from "./partner-application.controller";
import { partnerApplicationService } from "./partner-application.service";
import { createPartnerApplicationSchema, partnerApplicationStatusSchema } from "./partner-application.validation";

export const partnerApplicationRouter = Router();

/** Submitted from the partner app before the applicant has an account, so it is public. */
partnerApplicationRouter.post("/", validate({ body: createPartnerApplicationSchema }), asyncHandler(partnerApplicationController.create));

/** Pending count — polled by super-admin sidebar badge every 30s. */
partnerApplicationRouter.get(
  "/pending-count",
  authenticate,
  requirePermission("partners:read"),
  asyncHandler(partnerApplicationController.pendingCount),
);

partnerApplicationRouter.get(
  "/",
  authenticate,
  requirePermission("partners:read"),
  asyncHandler(partnerApplicationController.list),
);
partnerApplicationRouter.get(
  "/:id",
  authenticate,
  requirePermission("partners:read"),
  validate({ params: idParamSchema }),
  asyncHandler(partnerApplicationController.get),
);
partnerApplicationRouter.post(
  "/:id/status",
  authenticate,
  requirePermission("partners:verify"),
  validate({ params: idParamSchema, body: partnerApplicationStatusSchema }),
  asyncHandler(partnerApplicationController.setStatus),
);

/** PATCH /:id/review — called by the super-admin UI; maps { action, reviewNote } -> setStatus */
const reviewSchema = z.object({
  action: z.enum(["APPROVE", "REJECT"]),
  reviewNote: z.string().trim().max(500).optional(),
});
partnerApplicationRouter.patch(
  "/:id/review",
  authenticate,
  requirePermission("partners:verify"),
  validate({ params: idParamSchema, body: reviewSchema }),
  asyncHandler(async (req, res) => {
    const auth = requireAuth(req);
    const statusMap = { APPROVE: "APPROVED", REJECT: "REJECTED" } as const;
    const result = await partnerApplicationService.setStatus(
      req.params.id!,
      statusMap[req.body.action as "APPROVE" | "REJECT"],
      req.body.reviewNote,
      auth.userId,
    );
    return ok(res, result);
  }),
);
