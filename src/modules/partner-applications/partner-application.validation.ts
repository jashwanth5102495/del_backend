import { z } from "zod";

const optionalText = (max: number) => z.string().trim().max(max).optional().or(z.literal(""));

export const createPartnerApplicationSchema = z.object({
  fullName: z.string().trim().min(2, "Enter your full name").max(120),
  email: z.string().trim().email("Enter a valid email address").max(160),
  phone: z.string().trim().regex(/^5\d{8}$/, "Enter a valid 9 digit mobile number"),
  dateOfBirth: optionalText(20),
  gender: z.enum(["Male", "Female", "Other"]).optional(),
  address: optionalText(500),
  partnerType: z.enum(["Delivery partner"]).optional(),
  kitchenName: optionalText(160),
  city: optionalText(80),
  pincode: z.string().trim().regex(/^\d{6}$/, "Enter a valid 6 digit pincode").optional().or(z.literal("")),
  experienceYears: optionalText(10),
  fssaiNumber: optionalText(20),
  gstin: optionalText(20),
  about: optionalText(1000),
  documents: z
    .array(
      z.object({
        key: z.string().trim().max(40),
        name: z.string().trim().max(160),
        url: z.string().url().optional(),
      }),
    )
    .max(15)
    .optional(),
});

export type CreatePartnerApplicationInput = z.infer<typeof createPartnerApplicationSchema>;

export const partnerApplicationStatusSchema = z.object({
  status: z.enum(["PENDING", "APPROVED", "REJECTED"]),
  note: z.string().trim().max(500).optional(),
});
