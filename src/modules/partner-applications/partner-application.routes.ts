import { Router } from "express";
import { z } from "zod";
import { asyncHandler } from "../../common/async-handler";
import { authenticate } from "../../middleware/auth";
import { requirePermission } from "../../middleware/permissions";
import { validate } from "../../middleware/validate";
import { idParamSchema } from "@flp/shared-validation";
import { partnerApplicationController } from "./partner-application.controller";
import { createPartnerApplicationSchema, partnerApplicationStatusSchema } from "./partner-application.validation";

export const partnerApplicationRouter = Router();

/** Submitted from the partner app before the applicant has an account, so it is public. */
partnerApplicationRouter.post("/", validate({ body: createPartnerApplicationSchema }), asyncHandler(partnerApplicationController.create));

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
