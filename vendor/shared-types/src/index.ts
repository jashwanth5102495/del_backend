/**
 * Canonical domain vocabulary shared by the API, admin web and both mobile apps.
 * Values mirror the Prisma enums in backend/prisma/schema.prisma.
 */

export type Uuid = string;

/* ------------------------------------------------------------------ enums */

export const ACCOUNT_TYPES = ["INDIVIDUAL", "BUSINESS", "FACTORY"] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];

export const USER_STATUSES = ["ACTIVE", "PENDING", "SUSPENDED", "REJECTED"] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

export const BUSINESS_VERIFICATION_STATUSES = ["PENDING", "UNDER_REVIEW", "VERIFIED", "REJECTED"] as const;
export type VerificationStatus = (typeof BUSINESS_VERIFICATION_STATUSES)[number];

export const PARTNER_STATUSES = ["REGISTERED", "PENDING_VERIFICATION", "VERIFIED", "REJECTED", "SUSPENDED"] as const;
export type PartnerStatus = (typeof PARTNER_STATUSES)[number];

export const DOCUMENT_TYPES = [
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
] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

export const DOCUMENT_STATUSES = ["PENDING", "APPROVED", "REJECTED"] as const;
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];

export const PRODUCT_STATUSES = ["DRAFT", "ACTIVE", "INACTIVE", "ARCHIVED"] as const;
export type ProductStatus = (typeof PRODUCT_STATUSES)[number];

export const PRICE_TIERS = ["RETAIL", "WHOLESALE", "BULK", "FACTORY"] as const;
export type PriceTier = (typeof PRICE_TIERS)[number];

export const STOCK_MOVEMENT_TYPES = ["RECEIPT", "ISSUE", "TRANSFER_IN", "TRANSFER_OUT", "ADJUSTMENT", "RESERVATION_RELEASE"] as const;
export type StockMovementType = (typeof STOCK_MOVEMENT_TYPES)[number];

export const ORDER_TYPES = ["B2C", "B2B", "WHOLESALE", "FACTORY"] as const;
export type OrderType = (typeof ORDER_TYPES)[number];

export const ORDER_STATUSES = [
  "PENDING_PAYMENT",
  "PLACED",
  "CONFIRMED",
  "PROCESSING",
  "PACKED",
  "READY_FOR_DISPATCH",
  "DISPATCHED",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "CANCELLED",
  "RETURN_REQUESTED",
  "RETURNED",
  "REFUNDED",
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const PAYMENT_STATUSES = ["PENDING", "AUTHORIZED", "CAPTURED", "FAILED", "REFUNDED", "PARTIALLY_REFUNDED", "CANCELLED"] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const PAYMENT_METHODS = ["COD", "RAZORPAY", "BANK_TRANSFER", "CREDIT_ACCOUNT"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const BOOKING_TYPES = ["IMMEDIATE", "SCHEDULED", "QUOTATION"] as const;
export type BookingType = (typeof BOOKING_TYPES)[number];

export const BOOKING_STATUSES = [
  "DRAFT",
  "AWAITING_QUOTATION",
  "QUOTED",
  "PENDING_ASSIGNMENT",
  "SEARCHING_PARTNER",
  "ASSIGNED",
  "PARTNER_ACCEPTED",
  "EN_ROUTE_PICKUP",
  "AT_PICKUP",
  "LOADED",
  "IN_TRANSIT",
  "NEARING_DESTINATION",
  "DELIVERED",
  "COMPLETED",
  "CANCELLED",
  "EXPIRED",
  "REJECTED_BY_PARTNER",
] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

export const TRIP_STATUSES = ["CREATED", "STARTED", "PAUSED", "COMPLETED", "CANCELLED"] as const;
export type TripStatus = (typeof TRIP_STATUSES)[number];

export const QUOTATION_STATUSES = ["REQUESTED", "SENT", "ACCEPTED", "REJECTED", "EXPIRED"] as const;
export type QuotationStatus = (typeof QUOTATION_STATUSES)[number];

export const PAYOUT_STATUSES = ["REQUESTED", "APPROVED", "PROCESSING", "PAID", "REJECTED"] as const;
export type PayoutStatus = (typeof PAYOUT_STATUSES)[number];

export const INVOICE_TYPES = ["ORDER", "TRANSPORT", "CREDIT_NOTE"] as const;
export type InvoiceType = (typeof INVOICE_TYPES)[number];

export const NOTIFICATION_CHANNELS = ["IN_APP", "PUSH", "SMS", "EMAIL"] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];

/* ------------------------------------------------------ tracking timeline */

export const TRACKING_STAGES = [
  "BOOKING_CREATED",
  "ORDER_CONFIRMED",
  "PARTNER_ASSIGNED",
  "DRIVER_REACHED_PICKUP",
  "CARGO_PICKED_UP",
  "IN_TRANSIT",
  "NEARING_DESTINATION",
  "DELIVERED",
] as const;
export type TrackingStage = (typeof TRACKING_STAGES)[number];

/**
 * Each stage maps to the booking statuses that produce it. The API uses this map
 * to append timeline records; neither mobile app may hardcode timeline entries.
 */
export const STAGE_FOR_BOOKING_STATUS: Partial<Record<BookingStatus, TrackingStage>> = {
  PENDING_ASSIGNMENT: "BOOKING_CREATED",
  SEARCHING_PARTNER: "BOOKING_CREATED",
  ASSIGNED: "PARTNER_ASSIGNED",
  PARTNER_ACCEPTED: "PARTNER_ASSIGNED",
  EN_ROUTE_PICKUP: "PARTNER_ASSIGNED",
  AT_PICKUP: "DRIVER_REACHED_PICKUP",
  LOADED: "CARGO_PICKED_UP",
  IN_TRANSIT: "IN_TRANSIT",
  NEARING_DESTINATION: "NEARING_DESTINATION",
  DELIVERED: "DELIVERED",
  COMPLETED: "DELIVERED",
};

export const TRACKING_STAGE_LABELS: Record<TrackingStage, string> = {
  BOOKING_CREATED: "Booking Created",
  ORDER_CONFIRMED: "Order Confirmed",
  PARTNER_ASSIGNED: "Partner Assigned",
  DRIVER_REACHED_PICKUP: "Driver Reached Pickup",
  CARGO_PICKED_UP: "Cargo Picked Up",
  IN_TRANSIT: "Shipment In Transit",
  NEARING_DESTINATION: "Nearing Destination",
  DELIVERED: "Delivered Successfully",
};

/* ------------------------------------------------------------ API envelope */

export interface ApiSuccess<T> {
  success: true;
  data: T;
  meta?: PageMeta & Record<string, unknown>;
}

export interface ApiFailure {
  success: false;
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
  requestId?: string;
}

export type ApiResponse<T> = ApiSuccess<T> | ApiFailure;

export interface PageMeta {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface Paginated<T> {
  items: T[];
  meta: PageMeta;
}

/* ------------------------------------------------------------------ DTOs */

export interface AuthUser {
  id: Uuid;
  fullName: string;
  email: string | null;
  phone: string | null;
  accountType: AccountType;
  status: UserStatus;
  roles: string[];
  permissions: string[];
  avatarUrl?: string | null;
}

export interface AuthSession {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  user: AuthUser;
}

export interface AddressDto {
  id: Uuid;
  label: string;
  contactName: string;
  contactPhone: string;
  line1: string;
  line2?: string | null;
  landmark?: string | null;
  city: string;
  state: string;
  pincode: string;
  country: string;
  latitude?: number | null;
  longitude?: number | null;
  isDefault: boolean;
}

export interface CategoryDto {
  id: Uuid;
  name: string;
  slug: string;
  description?: string | null;
  parentId?: Uuid | null;
  imageUrl?: string | null;
  isActive: boolean;
  sortOrder: number;
  productCount?: number;
}

export interface ProductPriceDto {
  id?: Uuid;
  tier: PriceTier;
  currency: string;
  unitPricePaise: number;
  minQty: number;
  maxQty?: number | null;
}

export interface ProductDto {
  id: Uuid;
  sku: string;
  name: string;
  slug: string;
  description: string;
  shortDescription?: string | null;
  status: ProductStatus;
  unit: string;
  packSize?: string | null;
  brand?: string | null;
  grade?: string | null;
  gstPercent: number;
  minOrderQty: number;
  maxOrderQty?: number | null;
  isPerishable: boolean;
  shelfLifeDays?: number | null;
  categoryId: Uuid;
  category?: Pick<CategoryDto, "id" | "name" | "slug">;
  images: { id: Uuid; url: string; alt?: string | null; sortOrder: number }[];
  prices: ProductPriceDto[];
  availableQty?: number;
  attributes?: Record<string, string> | null;
}

export interface CartItemDto {
  id: Uuid;
  productId: Uuid;
  productName: string;
  imageUrl?: string | null;
  quantity: number;
  unitPricePaise: number;
  lineTotalPaise: number;
  unit: string;
  minOrderQty: number;
}

export interface CartDto {
  id: Uuid;
  items: CartItemDto[];
  subtotalPaise: number;
  taxPaise: number;
  totalPaise: number;
  itemCount: number;
  couponCode?: string | null;
}

export interface OrderItemDto {
  id: Uuid;
  productId: Uuid;
  productName: string;
  sku: string;
  quantity: number;
  unit: string;
  unitPricePaise: number;
  taxPercent: number;
  taxPaise: number;
  lineTotalPaise: number;
}

export interface OrderDto {
  id: Uuid;
  orderNumber: string;
  orderType: OrderType;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  paymentMethod: PaymentMethod;
  customerId: Uuid;
  customerName?: string;
  businessName?: string | null;
  subtotalPaise: number;
  discountPaise: number;
  taxPaise: number;
  deliveryFeePaise: number;
  totalPaise: number;
  currency: string;
  placedAt: string;
  scheduledFor?: string | null;
  items: OrderItemDto[];
  shippingAddress?: AddressDto | null;
  shipment?: ShipmentDto | null;
  timeline?: TrackingEventDto[];
}

export interface ShipmentDto {
  id: Uuid;
  shipmentNumber: string;
  status: OrderStatus;
  warehouseId?: Uuid | null;
  warehouseName?: string | null;
  partnerId?: Uuid | null;
  partnerName?: string | null;
  vehicleNumber?: string | null;
  bookingId?: Uuid | null;
  tracking?: TrackingSnapshotDto | null;
}

export interface CargoDetailsDto {
  cargoCategory: string;
  description: string;
  weightKg: number;
  quantity: number;
  packages?: number | null;
  lengthCm?: number | null;
  widthCm?: number | null;
  heightCm?: number | null;
  isFragile: boolean;
  requiresRefrigeration: boolean;
  specialInstructions?: string | null;
}

export interface BookingStopDto {
  id?: Uuid;
  sequence: number;
  type: "PICKUP" | "STOP" | "DROPOFF";
  contactName: string;
  contactPhone: string;
  addressLine: string;
  city: string;
  state: string;
  pincode: string;
  latitude: number;
  longitude: number;
  scheduledAt?: string | null;
  notes?: string | null;
}

export interface BookingDto {
  id: Uuid;
  bookingNumber: string;
  bookingType: BookingType;
  status: BookingStatus;
  vehicleCategoryId?: Uuid | null;
  vehicleCategoryName?: string | null;
  customerId: Uuid;
  customerName?: string;
  businessName?: string | null;
  cargo: CargoDetailsDto;
  stops: BookingStopDto[];
  distanceKm: number;
  estimatedDurationMinutes: number;
  vehicleCount: number;
  baseFarePaise: number;
  distanceFarePaise: number;
  weightFarePaise: number;
  loadingChargePaise: number;
  waitingChargePaise: number;
  platformFeePaise: number;
  taxPaise: number;
  totalPaise: number;
  partnerEarningPaise: number;
  platformCommissionPaise: number;
  paymentMethod: PaymentMethod;
  scheduledAt?: string | null;
  pickupWindowStart?: string | null;
  pickupWindowEnd?: string | null;
  createdAt: string;
  assignedPartner?: PartnerSummaryDto | null;
  vehicle?: VehicleDto | null;
  quotation?: TransportQuotationDto | null;
  tracking?: TrackingSnapshotDto | null;
  timeline?: TrackingEventDto[];
}

export interface TransportQuotationDto {
  id: Uuid;
  quotationNumber: string;
  status: QuotationStatus;
  bookingId?: Uuid | null;
  amountPaise: number;
  taxPaise: number;
  totalPaise: number;
  validUntil: string;
  notes?: string | null;
  createdAt: string;
}

export interface PartnerSummaryDto {
  id: Uuid;
  userId: Uuid;
  fullName: string;
  phone: string;
  rating: number;
  totalTrips: number;
  status: PartnerStatus;
  isOnline: boolean;
  photoUrl?: string | null;
  vehicle?: VehicleDto | null;
  lastLocation?: TrackingLocationDto | null;
}

export interface VehicleDto {
  id: Uuid;
  registrationNumber: string;
  categoryId: Uuid;
  categoryName?: string;
  make?: string | null;
  model?: string | null;
  capacityKg: number;
  bodyType?: string | null;
  isActive: boolean;
  verificationStatus: VerificationStatus;
}

export interface TrackingLocationDto {
  latitude: number;
  longitude: number;
  heading?: number | null;
  speedKph?: number | null;
  accuracyMeters?: number | null;
  recordedAt: string;
}

export interface TrackingEventDto {
  id: Uuid;
  stage: TrackingStage;
  status: string;
  title: string;
  description?: string | null;
  occurredAt: string;
  actorName?: string | null;
}

export interface TrackingSnapshotDto {
  bookingId?: Uuid | null;
  orderId?: Uuid | null;
  status: string;
  driver?: {
    id: Uuid;
    name: string;
    phone: string;
    rating: number;
    photoUrl?: string | null;
  } | null;
  vehicle?: VehicleDto | null;
  lastLocation: TrackingLocationDto | null;
  pickup: { latitude: number; longitude: number; label: string } | null;
  dropoff: { latitude: number; longitude: number; label: string } | null;
  routePolyline?: string | null;
  distanceRemainingKm?: number | null;
  etaMinutes?: number | null;
  etaAt?: string | null;
  progressPercent?: number | null;
  updatedAt?: string | null;
  isStale: boolean;
  gpsStatus: "LIVE" | "STALE" | "OFFLINE";
  timeline: TrackingEventDto[];
}

export interface InvoiceDto {
  id: Uuid;
  invoiceNumber: string;
  type: InvoiceType;
  status: "DRAFT" | "ISSUED" | "PAID" | "VOID";
  orderId?: Uuid | null;
  bookingId?: Uuid | null;
  customerName: string;
  subtotalPaise: number;
  taxPaise: number;
  totalPaise: number;
  issuedAt: string;
  dueAt?: string | null;
  pdfUrl?: string | null;
  gstin?: string | null;
}

export interface NotificationDto {
  id: Uuid;
  title: string;
  body: string;
  type: string;
  isRead: boolean;
  createdAt: string;
  data?: Record<string, unknown> | null;
}

export interface PartnerEarningsSummary {
  todayPaise: number;
  weekPaise: number;
  monthPaise: number;
  lifetimePaise: number;
  pendingPayoutPaise: number;
  walletBalancePaise: number;
  completedTrips: number;
  platformCommissionPaise: number;
}

export interface DashboardSummary {
  revenuePaise: number;
  monthlyRevenuePaise: number;
  totalOrders: number;
  b2cOrders: number;
  b2bOrders: number;
  logisticsBookings: number;
  activeDeliveries: number;
  totalCustomers: number;
  registeredBusinesses: number;
  activeDrivers: number;
  totalVehicles: number;
  pendingVerifications: number;
  deliveryPerformancePercent: number;
  orderTrend: { date: string; b2c: number; b2b: number }[];
  revenueTrend: { month: string; revenuePaise: number }[];
  recentOrders: OrderDto[];
  activeBookings: BookingDto[];
}

/* ------------------------------------------------------------ socket DTOs */

export interface LocationUpdatePayload {
  bookingId?: Uuid;
  shipmentId?: Uuid;
  latitude: number;
  longitude: number;
  heading?: number;
  speedKph?: number;
  accuracyMeters?: number;
  recordedAt: string;
  clientEventId?: string;
}
