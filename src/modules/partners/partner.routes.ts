import { Router } from "express";
import { z } from "zod";
import { asyncHandler } from "../../common/async-handler";
import { authenticate } from "../../middleware/auth";
import { requirePermission } from "../../middleware/permissions";
import { validate } from "../../middleware/validate";
import { idParamSchema } from "@flp/shared-validation";
import {
  bankAccountSchema,
  documentUploadSchema,
  offerResponseSchema,
  partnerOnboardingSchema,
  payoutRequestSchema,
  vehicleSchema,
  verificationDecisionSchema,
} from "@flp/shared-validation";
import { partnerController } from "./partner.controller";
import { updateBookingStatusBody } from "../bookings/booking.validation";

export const partnerRouter = Router();
partnerRouter.use(authenticate);

/* --------------------------------------------------------------- partner self */

partnerRouter.get("/me", asyncHandler(partnerController.me));
partnerRouter.post("/me/onboarding", validate({ body: partnerOnboardingSchema }), asyncHandler(partnerController.onboard));
partnerRouter.patch(
  "/me/availability",
  validate({
    body: z.object({
      isOnline: z.boolean(),
      latitude: z.number().min(-90).max(90).optional(),
      longitude: z.number().min(-180).max(180).optional(),
    }),
  }),
  asyncHandler(partnerController.availability),
);
partnerRouter.get("/me/vehicles", asyncHandler(partnerController.vehicles));
partnerRouter.post("/me/vehicles", validate({ body: vehicleSchema }), asyncHandler(partnerController.addVehicle));
partnerRouter.patch(
  "/me/vehicles/:vehicleId",
  validate({
    params: z.object({ vehicleId: z.string().uuid() }),
    body: z.object({
      make: z.string().max(60).nullable().optional(),
      model: z.string().max(60).nullable().optional(),
      bodyType: z.string().max(60).nullable().optional(),
      isActive: z.boolean().optional(),
    }),
  }),
  asyncHandler(partnerController.updateVehicle),
);
partnerRouter.get("/me/documents", asyncHandler(partnerController.documents));
partnerRouter.post("/me/documents", validate({ body: documentUploadSchema }), asyncHandler(partnerController.uploadDocument));
partnerRouter.post("/me/bank-account", validate({ body: bankAccountSchema }), asyncHandler(partnerController.bankAccount));
partnerRouter.get("/me/earnings", asyncHandler(partnerController.earnings));
partnerRouter.get("/me/requests", asyncHandler(partnerController.requests));
partnerRouter.post(
  "/me/offers/:bookingId/respond",
  validate({ params: z.object({ bookingId: z.string().uuid() }), body: offerResponseSchema }),
  asyncHandler(partnerController.respondOffer),
);
partnerRouter.get("/me/trips", asyncHandler(partnerController.trips));
partnerRouter.patch(
  "/me/trips/:id/status",
  validate({ params: idParamSchema, body: updateBookingStatusBody }),
  asyncHandler(partnerController.updateTripStatus),
);
partnerRouter.get("/me/wallet", asyncHandler(partnerController.wallet));
partnerRouter.post("/me/payouts", validate({ body: payoutRequestSchema }), asyncHandler(partnerController.requestPayout));

/* ------------------------------------------------------------------- admin */

partnerRouter.get("/", requirePermission("partners:read"), asyncHandler(partnerController.list));
partnerRouter.get("/:id", requirePermission("partners:read"), validate({ params: idParamSchema }), asyncHandler(partnerController.get));
partnerRouter.post(
  "/:id/verify",
  requirePermission("partners:verify"),
  validate({ params: idParamSchema, body: verificationDecisionSchema }),
  asyncHandler(partnerController.verify),
);
partnerRouter.post(
  "/:id/suspend",
  requirePermission("partners:write"),
  validate({ params: idParamSchema, body: z.object({ suspended: z.boolean() }) }),
  asyncHandler(partnerController.suspend),
);
partnerRouter.post(
  "/documents/:documentId/review",
  requirePermission("partners:verify"),
  validate({ params: z.object({ documentId: z.string().uuid() }), body: verificationDecisionSchema }),
  asyncHandler(partnerController.reviewDocument),
);
