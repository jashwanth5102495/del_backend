import { z } from "zod";

/* ----------------------------------------------------------------- shared */

export const uuidSchema = z.string().uuid("Must be a valid id");
export const phoneSchema = z
  .string()
  .trim()
  .regex(/^(?:5\d{8}|[6-9]\d{9})$/, "Enter a valid UAE or Indian mobile number");
export const pincodeSchema = z.string().trim().regex(/^\d{6}$/, "Enter a valid 6 digit pincode");
export const emailSchema = z.string().trim().toLowerCase().email("Enter a valid email address");
export const passwordSchema = z
  .string()
  .min(8, "Password must be at least 8 characters")
  .max(72, "Password is too long")
  .regex(/[A-Za-z]/, "Password must include a letter")
  .regex(/\d/, "Password must include a number");

export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(120).optional(),
  sortBy: z.string().max(40).optional(),
  sortOrder: z.enum(["asc", "desc"]).default("desc"),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
});
export type PaginationQuery = z.infer<typeof paginationSchema>;

export const idParamSchema = z.object({ id: uuidSchema });

export const geoPointSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
});

export const addressSchema = z.object({
  label: z.string().trim().min(1).max(40).default("Home"),
  contactName: z.string().trim().min(2).max(80),
  contactPhone: phoneSchema,
  line1: z.string().trim().min(3).max(160),
  line2: z.string().trim().max(160).optional().nullable(),
  landmark: z.string().trim().max(120).optional().nullable(),
  city: z.string().trim().min(2).max(80),
  state: z.string().trim().min(2).max(80),
  pincode: pincodeSchema,
  country: z.string().trim().default("India"),
  latitude: z.number().min(-90).max(90).optional().nullable(),
  longitude: z.number().min(-180).max(180).optional().nullable(),
  isDefault: z.boolean().default(false),
});
export type AddressInput = z.infer<typeof addressSchema>;

/* ------------------------------------------------------------------- auth */

export const loginSchema = z.object({
  // Accepts a full email address or a short staff ID such as "admin".
  email: z.string().trim().min(3, "Enter your ID or email address").max(160),
  password: z.string().min(1, "Password is required"),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const requestOtpSchema = z.object({
  phone: phoneSchema,
  /** Dial code chosen in the app (e.g. "971") so WhatsApp gets a full number. */
  countryCode: z.string().trim().regex(/^\d{1,4}$/, "Enter a valid dial code").optional(),
  purpose: z.enum(["LOGIN", "REGISTER"]).default("LOGIN"),
});

export const verifyOtpSchema = z.object({
  phone: phoneSchema,
  otp: z.string().regex(/^\d{6}$/, "Enter the 6 digit code"),
  countryCode: z.string().trim().regex(/^\d{1,4}$/, "Enter a valid dial code").optional(),
  purpose: z.enum(["LOGIN", "REGISTER"]).default("LOGIN"),
});

export const registerSchema = z.object({
  fullName: z.string().trim().min(2).max(80),
  phone: phoneSchema,
  otp: z.string().regex(/^\d{6}$/, "Enter the 6 digit code sent to your phone"),
  email: emailSchema.optional(),
  accountType: z.enum(["INDIVIDUAL", "BUSINESS", "FACTORY"]),
  businessName: z.string().trim().min(2).max(160).optional(),
  businessType: z
    .enum(["RETAILER", "WHOLESALER", "DISTRIBUTOR", "RESTAURANT", "SUPERMARKET", "MANUFACTURER", "OTHER"])
    .optional(),
  gstin: z
    .string()
    .trim()
    .regex(/^\d{2}[A-Z]{5}\d{4}[A-Z]{1}[A-Z\d]{1}[Z]{1}[A-Z\d]{1}$/, "Enter a valid GSTIN")
    .optional(),
}).refine((v) => v.accountType === "INDIVIDUAL" || !!v.businessName, {
  message: "Business name is required for business accounts",
  path: ["businessName"],
});
export type RegisterInput = z.infer<typeof registerSchema>;

export const refreshTokenSchema = z.object({ refreshToken: z.string().min(10) });

export const forgotPasswordSchema = z.object({ email: emailSchema });
export const resetPasswordSchema = z.object({
  token: z.string().min(10),
  password: passwordSchema,
});
export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: passwordSchema,
});

/* --------------------------------------------------------------- products */

export const priceTierSchema = z.object({
  tier: z.enum(["RETAIL", "WHOLESALE", "BULK", "FACTORY"]),
  unitPricePaise: z.number().int().min(1),
  minQty: z.number().int().min(1).default(1),
  maxQty: z.number().int().min(1).nullable().optional(),
  currency: z.string().default("INR"),
}).refine((v) => v.maxQty == null || v.maxQty >= v.minQty, {
  message: "maxQty must be greater than or equal to minQty",
  path: ["maxQty"],
});

export const productSchema = z.object({
  name: z.string().trim().min(2).max(160),
  sku: z.string().trim().min(2).max(60),
  description: z.string().trim().min(10).max(5000),
  shortDescription: z.string().trim().max(240).optional().nullable(),
  categoryId: uuidSchema,
  unit: z.string().trim().min(1).max(20),
  packSize: z.string().trim().max(60).optional().nullable(),
  brand: z.string().trim().max(80).optional().nullable(),
  grade: z.string().trim().max(40).optional().nullable(),
  gstPercent: z.number().min(0).max(28).default(5),
  minOrderQty: z.number().int().min(1).default(1),
  maxOrderQty: z.number().int().min(1).nullable().optional(),
  isPerishable: z.boolean().default(false),
  shelfLifeDays: z.number().int().min(0).nullable().optional(),
  status: z.enum(["DRAFT", "ACTIVE", "INACTIVE", "ARCHIVED"]).default("DRAFT"),
  images: z.array(z.object({ url: z.string().url(), alt: z.string().max(120).optional().nullable(), sortOrder: z.number().int().default(0) })).default([]),
  prices: z.array(priceTierSchema).min(1, "At least a retail price is required"),
  attributes: z.record(z.string(), z.string()).optional().nullable(),
});
export type ProductInput = z.infer<typeof productSchema>;

export const categorySchema = z.object({
  name: z.string().trim().min(2).max(80),
  slug: z.string().trim().regex(/^[a-z0-9-]+$/, "Lowercase letters, numbers and dashes only").optional(),
  description: z.string().trim().max(500).optional().nullable(),
  parentId: uuidSchema.nullable().optional(),
  imageUrl: z.string().url().nullable().optional(),
  isActive: z.boolean().default(true),
  sortOrder: z.number().int().default(0),
});

/* ------------------------------------------------------------------- cart */

export const addCartItemSchema = z.object({
  productId: uuidSchema,
  quantity: z.number().int().min(1).max(100000),
});

export const updateCartItemSchema = z.object({
  quantity: z.number().int().min(1).max(100000),
});

export const applyCouponSchema = z.object({ code: z.string().trim().min(2).max(40) });

/* ------------------------------------------------------------------ order */

export const checkoutSchema = z.object({
  addressId: uuidSchema,
  paymentMethod: z.enum(["COD", "RAZORPAY", "CREDIT_ACCOUNT"]).default("COD"),
  couponCode: z.string().trim().min(2).max(40).optional().nullable(),
  scheduledFor: z.string().datetime().optional().nullable(),
  customerNote: z.string().trim().max(500).optional().nullable(),
  idempotencyKey: z.string().trim().min(8).max(80).optional(),
});

export const updateOrderStatusSchema = z.object({
  status: z.enum([
    "PLACED",
    "CONFIRMED",
    "PROCESSING",
    "PACKED",
    "READY_FOR_DISPATCH",
    "DISPATCHED",
    "OUT_FOR_DELIVERY",
    "DELIVERED",
    "CANCELLED",
  ]),
  note: z.string().trim().max(500).optional(),
});

export const returnRequestSchema = z.object({
  reason: z.string().trim().min(5).max(500),
  items: z.array(z.object({ orderItemId: uuidSchema, quantity: z.number().int().min(1) })).min(1),
});

/* ---------------------------------------------------------------- booking */

export const bookingStopSchema = z.object({
  sequence: z.number().int().min(0),
  type: z.enum(["PICKUP", "STOP", "DROPOFF"]),
  contactName: z.string().trim().min(2).max(80),
  contactPhone: phoneSchema,
  addressLine: z.string().trim().min(5).max(240),
  city: z.string().trim().min(2).max(80),
  state: z.string().trim().min(2).max(80),
  pincode: pincodeSchema,
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  scheduledAt: z.string().datetime().optional().nullable(),
  notes: z.string().trim().max(300).optional().nullable(),
});

export const cargoDetailsSchema = z.object({
  cargoCategory: z.string().trim().min(2).max(60),
  description: z.string().trim().min(5).max(1000),
  weightKg: z.number().positive().max(60000),
  quantity: z.number().int().positive().max(100000),
  packages: z.number().int().positive().nullable().optional(),
  lengthCm: z.number().positive().nullable().optional(),
  widthCm: z.number().positive().nullable().optional(),
  heightCm: z.number().positive().nullable().optional(),
  isFragile: z.boolean().default(false),
  requiresRefrigeration: z.boolean().default(false),
  specialInstructions: z.string().trim().max(500).optional().nullable(),
});

export const createBookingSchema = z.object({
  bookingType: z.enum(["IMMEDIATE", "SCHEDULED", "QUOTATION"]),
  vehicleCategoryId: uuidSchema,
  vehicleCount: z.number().int().min(1).max(20).default(1),
  stops: z.array(bookingStopSchema).min(2, "A pickup and a drop-off are required").max(10),
  cargo: cargoDetailsSchema,
  scheduledAt: z.string().datetime().optional().nullable(),
  pickupWindowStart: z.string().datetime().optional().nullable(),
  pickupWindowEnd: z.string().datetime().optional().nullable(),
  paymentMethod: z.enum(["COD", "RAZORPAY", "BANK_TRANSFER", "CREDIT_ACCOUNT"]).default("COD"),
  notes: z.string().trim().max(500).optional().nullable(),
  idempotencyKey: z.string().trim().min(8).max(80).optional(),
}).refine((v) => v.bookingType !== "SCHEDULED" || !!v.scheduledAt, {
  message: "Scheduled bookings require a pickup date and time",
  path: ["scheduledAt"],
}).refine(
  (v) => {
    const pickups = v.stops.filter((s) => s.type === "PICKUP").length;
    const dropoffs = v.stops.filter((s) => s.type === "DROPOFF").length;
    return pickups >= 1 && dropoffs >= 1;
  },
  { message: "Booking needs at least one pickup and one drop-off", path: ["stops"] },
);
export type CreateBookingInput = z.infer<typeof createBookingSchema>;

export const bookingStatusSchema = z.object({
  status: z.enum([
    "PENDING_ASSIGNMENT",
    "SEARCHING_PARTNER",
    "EN_ROUTE_PICKUP",
    "AT_PICKUP",
    "LOADED",
    "IN_TRANSIT",
    "NEARING_DESTINATION",
    "DELIVERED",
    "COMPLETED",
    "CANCELLED",
  ]),
  note: z.string().trim().max(500).optional(),
  otp: z.string().regex(/^\d{4,6}$/).optional(),
});

export const assignPartnerSchema = z.object({
  partnerId: uuidSchema,
  vehicleId: uuidSchema,
  note: z.string().trim().max(300).optional(),
});

export const locationUpdateSchema = z.object({
  bookingId: uuidSchema.optional(),
  shipmentId: uuidSchema.optional(),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  heading: z.number().min(0).max(360).optional(),
  speedKph: z.number().min(0).max(200).optional(),
  accuracyMeters: z.number().min(0).max(5000).optional(),
  recordedAt: z.string().datetime(),
  clientEventId: z.string().max(80).optional(),
});

export const quotationRequestSchema = z.object({
  bookingId: uuidSchema.optional(),
  orderId: uuidSchema.optional(),
  notes: z.string().trim().max(500).optional(),
  requestedPickupAt: z.string().datetime().optional().nullable(),
}).refine((v) => !!(v.bookingId || v.orderId), { message: "A booking or order is required" });

export const quotationRespondSchema = z.object({
  amountPaise: z.number().int().positive(),
  taxPaise: z.number().int().min(0).default(0),
  validUntil: z.string().datetime(),
  notes: z.string().trim().max(500).optional(),
});

/* ---------------------------------------------------------------- partner */

export const partnerOnboardingSchema = z.object({
  fullName: z.string().trim().min(2).max(80),
  dateOfBirth: z.string().datetime().optional().nullable(),
  addressLine: z.string().trim().min(5).max(240),
  city: z.string().trim().min(2).max(80),
  state: z.string().trim().min(2).max(80),
  pincode: pincodeSchema,
  drivingLicenceNumber: z.string().trim().min(6).max(30),
  drivingLicenceExpiry: z.string().datetime(),
  experienceYears: z.number().int().min(0).max(60).default(0),
});

export const vehicleSchema = z.object({
  categoryId: uuidSchema,
  registrationNumber: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2}\d{1,2}[A-Z]{1,3}\d{4}$/, "Enter a valid registration number, e.g. KA01AB1234"),
  make: z.string().trim().max(60).optional().nullable(),
  model: z.string().trim().max(60).optional().nullable(),
  capacityKg: z.number().int().positive().max(60000),
  bodyType: z.string().trim().max(60).optional().nullable(),
});

export const bankAccountSchema = z.object({
  accountHolderName: z.string().trim().min(2).max(120),
  accountNumber: z.string().trim().regex(/^\d{9,18}$/, "Enter a valid account number"),
  ifscCode: z.string().trim().toUpperCase().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, "Enter a valid IFSC code"),
  bankName: z.string().trim().min(2).max(120),
  branch: z.string().trim().max(120).optional().nullable(),
});

export const documentUploadSchema = z.object({
  type: z.enum([
    "DRIVING_LICENCE",
    "AADHAAR",
    "PAN",
    "VEHICLE_RC",
    "VEHICLE_INSURANCE",
    "VEHICLE_PERMIT",
    "VEHICLE_FITNESS",
    "BANK_PROOF",
    "GST_CERTIFICATE",
    "BUSINESS_REGISTRATION",
    "FSSAI_LICENSE",
  ]),
  documentNumber: z.string().trim().max(60).optional().nullable(),
  expiresAt: z.string().datetime().optional().nullable(),
  fileUrl: z.string().url(),
  vehicleId: uuidSchema.optional().nullable(),
});

export const availabilitySchema = z.object({
  isOnline: z.boolean(),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
});

export const offerResponseSchema = z.object({
  action: z.enum(["ACCEPT", "REJECT"]),
  reason: z.string().trim().max(200).optional(),
});

export const tripOtpSchema = z.object({ otp: z.string().regex(/^\d{4,6}$/) });

/* --------------------------------------------------------------- finance */

export const pricingConfigSchema = z.object({
  platformCommissionPercent: z.number().min(0).max(50),
  defaultGstPercent: z.number().min(0).max(28),
  logisticsGstPercent: z.number().min(0).max(28),
  platformFeePaise: z.number().int().min(0),
  freeDeliveryThresholdPaise: z.number().int().min(0).optional(),
  freeDeliveryRadiusKm: z.number().min(0).optional(),
});

export const vehiclePricingSchema = z.object({
  baseFarePaise: z.number().int().min(0),
  perKmPaise: z.number().int().min(0),
  perKgPaise: z.number().int().min(0),
  minimumFarePaise: z.number().int().min(0),
  loadingChargePaise: z.number().int().min(0).default(0),
  waitingChargePerHourPaise: z.number().int().min(0).default(0),
});

export const payoutRequestSchema = z.object({
  amountPaise: z.number().int().min(100),
  note: z.string().trim().max(300).optional(),
});

export const payoutDecisionSchema = z.object({
  action: z.enum(["APPROVE", "REJECT", "MARK_PAID"]),
  reference: z.string().trim().max(80).optional(),
  note: z.string().trim().max(300).optional(),
});

export const refundSchema = z.object({
  paymentId: uuidSchema,
  amountPaise: z.number().int().min(1),
  reason: z.string().trim().min(5).max(500),
});

/* ------------------------------------------------------------- promotions */

export const couponSchema = z.object({
  code: z.string().trim().toUpperCase().min(3).max(30),
  description: z.string().trim().max(240).optional().nullable(),
  discountType: z.enum(["PERCENT", "FLAT"]),
  discountValue: z.number().int().min(1),
  maxDiscountPaise: z.number().int().min(0).nullable().optional(),
  minOrderPaise: z.number().int().min(0).default(0),
  usageLimit: z.number().int().min(1).nullable().optional(),
  perUserLimit: z.number().int().min(1).default(1),
  startsAt: z.string().datetime(),
  endsAt: z.string().datetime(),
  isActive: z.boolean().default(true),
  appliesTo: z.enum(["ALL", "B2C", "B2B", "LOGISTICS"]).default("ALL"),
});

/* ----------------------------------------------------------------- support */

export const supportTicketSchema = z.object({
  subject: z.string().trim().min(5).max(160),
  description: z.string().trim().min(10).max(4000),
  category: z.enum(["ORDER", "DELIVERY", "PAYMENT", "BOOKING", "ACCOUNT", "OTHER"]).default("OTHER"),
  relatedOrderId: uuidSchema.optional().nullable(),
  relatedBookingId: uuidSchema.optional().nullable(),
  priority: z.enum(["LOW", "MEDIUM", "HIGH", "URGENT"]).default("MEDIUM"),
});

export const reviewSchema = z.object({
  rating: z.number().int().min(1).max(5),
  comment: z.string().trim().max(1000).optional().nullable(),
  orderId: uuidSchema.optional().nullable(),
  bookingId: uuidSchema.optional().nullable(),
  productId: uuidSchema.optional().nullable(),
});

/* ------------------------------------------------------------------ staff */

export const staffCreateSchema = z.object({
  fullName: z.string().trim().min(2).max(80),
  email: emailSchema,
  phone: phoneSchema.optional(),
  password: passwordSchema,
  roleKeys: z.array(z.string().min(3).max(40)).min(1, "Assign at least one role"),
});

export const staffUpdateSchema = z.object({
  fullName: z.string().trim().min(2).max(80).optional(),
  phone: phoneSchema.optional().nullable(),
  status: z.enum(["ACTIVE", "SUSPENDED"]).optional(),
  roleKeys: z.array(z.string().min(3).max(40)).optional(),
});

export const verificationDecisionSchema = z.object({
  action: z.enum(["APPROVE", "REJECT", "REQUEST_CHANGES"]),
  note: z.string().trim().max(500).optional(),
});

/* -------------------------------------------------------------- inventory */

export const stockReceiptSchema = z.object({
  warehouseId: uuidSchema,
  productId: uuidSchema,
  quantity: z.number().int().positive(),
  batchNumber: z.string().trim().max(60).optional().nullable(),
  expiresAt: z.string().datetime().optional().nullable(),
  unitCostPaise: z.number().int().min(0).optional().nullable(),
  note: z.string().trim().max(300).optional(),
});

export const stockTransferSchema = z.object({
  fromWarehouseId: uuidSchema,
  toWarehouseId: uuidSchema,
  productId: uuidSchema,
  quantity: z.number().int().positive(),
  note: z.string().trim().max(300).optional(),
});

export const businessProfileSchema = z.object({
  legalName: z.string().trim().min(2).max(160),
  tradeName: z.string().trim().max(160).optional().nullable(),
  gstin: z
    .string()
    .trim()
    .regex(/^\d{2}[A-Z]{5}\d{4}[A-Z]{1}[A-Z\d]{1}[Z]{1}[A-Z\d]{1}$/, "Enter a valid GSTIN"),
  pan: z.string().trim().regex(/^[A-Z]{5}\d{4}[A-Z]$/, "Enter a valid PAN").optional().nullable(),
  businessType: z.enum(["RETAILER", "WHOLESALER", "DISTRIBUTOR", "RESTAURANT", "SUPERMARKET", "MANUFACTURER", "OTHER"]),
  contactEmail: emailSchema.optional().nullable(),
  contactPhone: phoneSchema,
  creditRequestPaise: z.number().int().min(0).optional(),
  creditDays: z.number().int().min(0).max(120).optional(),
});
