import { z } from "zod";
import { bookingStatusSchema, createBookingSchema } from "@flp/shared-validation";

export const estimateBookingSchema = z.object({
  vehicleCategoryId: z.string().uuid(),
  stops: z.array(z.object({ latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180) })).min(2),
  weightKg: z.number().positive(),
  vehicleCount: z.number().int().min(1).max(20).default(1),
  waitingHours: z.number().min(0).max(72).optional(),
  requiresRefrigeration: z.boolean().optional(),
});

export const createBookingBody = createBookingSchema;

export const updateBookingStatusBody = bookingStatusSchema.extend({
  proofOfDelivery: z
    .object({
      receiverName: z.string().trim().min(2).max(120),
      photoUrl: z.string().url().optional(),
      notes: z.string().max(500).optional(),
      latitude: z.number().min(-90).max(90).optional(),
      longitude: z.number().min(-180).max(180).optional(),
    })
    .optional(),
});

export const cancelBookingBody = z.object({ reason: z.string().trim().min(3).max(300) });
