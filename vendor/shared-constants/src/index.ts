/** Permissions are `resource:action` strings, seeded into the database. */
export const PERMISSIONS = [
  "dashboard:read",
  "staff:read",
  "staff:write",
  "roles:read",
  "roles:write",
  "customers:read",
  "customers:write",
  "businesses:read",
  "businesses:verify",
  "partners:read",
  "partners:verify",
  "partners:write",
  "vehicles:read",
  "vehicles:write",
  "products:read",
  "products:write",
  "categories:read",
  "categories:write",
  "inventory:read",
  "inventory:write",
  "warehouses:read",
  "warehouses:write",
  "orders:read",
  "orders:write",
  "orders:fulfil",
  "bookings:read",
  "bookings:write",
  "bookings:assign",
  "tracking:read",
  "pricing:read",
  "pricing:write",
  "quotations:read",
  "quotations:write",
  "payments:read",
  "payments:write",
  "refunds:write",
  "commissions:read",
  "payouts:read",
  "payouts:write",
  "invoices:read",
  "invoices:write",
  "promotions:read",
  "promotions:write",
  "reviews:read",
  "support:read",
  "support:write",
  "reports:read",
  "settings:read",
  "settings:write",
  "audit:read",
  "notifications:write",
  "admin.whatsapp",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export const STAFF_ROLE_DEFINITIONS: Record<string, Permission[]> = {
  SUPER_ADMIN: [...PERMISSIONS],
  OPERATIONS_MANAGER: [
    "dashboard:read",
    "orders:read",
    "orders:write",
    "orders:fulfil",
    "bookings:read",
    "bookings:write",
    "bookings:assign",
    "tracking:read",
    "partners:read",
    "partners:write",
    "vehicles:read",
    "inventory:read",
    "warehouses:read",
    "support:read",
    "support:write",
    "quotations:read",
    "quotations:write",
    "reports:read",
    "notifications:write",
  ],
  FINANCE: [
    "dashboard:read",
    "orders:read",
    "payments:read",
    "payments:write",
    "refunds:write",
    "payouts:read",
    "payouts:write",
    "commissions:read",
    "invoices:read",
    "invoices:write",
    "pricing:read",
    "pricing:write",
    "reports:read",
    "businesses:read",
  ],
  WAREHOUSE: [
    "dashboard:read",
    "inventory:read",
    "inventory:write",
    "warehouses:read",
    "warehouses:write",
    "orders:read",
    "orders:fulfil",
    "products:read",
    "tracking:read",
  ],
  CUSTOMER_SUPPORT: [
    "dashboard:read",
    "customers:read",
    "orders:read",
    "bookings:read",
    "tracking:read",
    "support:read",
    "support:write",
    "reviews:read",
    "refunds:write",
  ],
  PARTNER_VERIFICATION: [
    "dashboard:read",
    "partners:read",
    "partners:verify",
    "vehicles:read",
    "vehicles:write",
    "businesses:read",
    "businesses:verify",
  ],
};

export const ADMIN_NAV_SECTIONS = [
  { key: "overview", label: "Overview", items: [{ label: "Dashboard", path: "/dashboard", permission: "dashboard:read" }] },
  {
    key: "operations",
    label: "Operations",
    items: [
      { label: "Orders", path: "/orders", permission: "orders:read" },
      { label: "Bookings", path: "/bookings", permission: "bookings:read" },
      { label: "Dispatch", path: "/dispatch", permission: "bookings:assign" },
      { label: "Live Tracking", path: "/tracking", permission: "tracking:read" },
      { label: "Quotations", path: "/quotations", permission: "quotations:read" },
    ],
  },
  {
    key: "catalogue",
    label: "Catalogue",
    items: [
      { label: "Products", path: "/products", permission: "products:read" },
      { label: "Categories", path: "/categories", permission: "categories:read" },
      { label: "Inventory", path: "/inventory", permission: "inventory:read" },
      { label: "Warehouses", path: "/warehouses", permission: "warehouses:read" },
      { label: "Promotions", path: "/promotions", permission: "promotions:read" },
    ],
  },
  {
    key: "network",
    label: "Network",
    items: [
      { label: "Customers", path: "/customers", permission: "customers:read" },
      { label: "Businesses", path: "/businesses", permission: "businesses:read" },
      { label: "Vehicles", path: "/vehicles", permission: "vehicles:read" },
    ],
  },
  {
    key: "partners",
    label: "Partners",
    items: [
      { label: "All Partners", path: "/partners", permission: "partners:read" },
      { label: "New Applications", path: "/partner-applications", permission: "partners:verify", badge: true },
      { label: "Verification", path: "/partners/verification", permission: "partners:verify" },
    ],
  },
  {
    key: "finance",
    label: "Finance",
    items: [
      { label: "Payments", path: "/payments", permission: "payments:read" },
      { label: "Payouts", path: "/payouts", permission: "payouts:read" },
      { label: "Invoices", path: "/invoices", permission: "invoices:read" },
      { label: "Pricing", path: "/pricing", permission: "pricing:read" },
      { label: "Reports", path: "/reports", permission: "reports:read" },
    ],
  },
  {
    key: "administration",
    label: "Administration",
    items: [
      { label: "Staff", path: "/staff", permission: "staff:read" },
      { label: "Roles", path: "/roles", permission: "roles:read" },
      { label: "Support", path: "/support", permission: "support:read" },
      { label: "Notifications", path: "/notifications", permission: "notifications:write" },
      { label: "OTP Connection", path: "/whatsapp", permission: "admin.whatsapp" },
      { label: "Settings", path: "/settings", permission: "settings:read" },
    ],
  },
] as const;

export const SOCKET_EVENTS = {
  DRIVER_LOCATION_UPDATE: "driver:location:update",
  TRACKING_SUBSCRIBE: "tracking:subscribe",
  TRACKING_UNSUBSCRIBE: "tracking:unsubscribe",
  BOOKING_CREATED: "booking:created",
  BOOKING_ASSIGNED: "booking:assigned",
  BOOKING_ACCEPTED: "booking:accepted",
  TRIP_STARTED: "trip:started",
  PICKUP_CONFIRMED: "pickup:confirmed",
  DELIVERY_STARTED: "delivery:started",
  DELIVERY_COMPLETED: "delivery:completed",
  BOOKING_CANCELLED: "booking:cancelled",
  TIMELINE_UPDATED: "tracking:timeline",
  ORDER_UPDATED: "order:updated",
  OFFER_CREATED: "offer:created",
  OFFER_EXPIRED: "offer:expired",
  NOTIFICATION: "notification:new",
} as const;

export type SocketEvent = (typeof SOCKET_EVENTS)[keyof typeof SOCKET_EVENTS];

export const SOCKET_ROOMS = {
  user: (userId: string) => `user:${userId}`,
  booking: (bookingId: string) => `booking:${bookingId}`,
  order: (orderId: string) => `order:${orderId}`,
  partner: (partnerId: string) => `partner:${partnerId}`,
  dispatch: () => "dispatch:operations",
  adminTracking: () => "admin:tracking",
} as const;

export const UNITS_OF_MEASURE = ["kg", "g", "litre", "ml", "piece", "packet", "bag", "carton", "pallet", "tonne", "dozen"] as const;

export const VEHICLE_CATEGORY_CODES = [
  "TWO_WHEELER",
  "THREE_WHEELER",
  "MINI_TRUCK",
  "PICKUP",
  "TEMPO",
  "TRUCK_14FT",
  "TRUCK_19FT",
  "TRUCK_22FT",
  "CONTAINER_32FT",
  "REFRIGERATED",
] as const;

export const CARGO_CATEGORIES = [
  "FOOD_GRAINS",
  "FRESH_PRODUCE",
  "FROZEN_GOODS",
  "PACKAGED_FOOD",
  "BEVERAGES",
  "DAIRY",
  "MACHINERY",
  "CONSTRUCTION_MATERIAL",
  "TEXTILES",
  "ELECTRONICS",
  "GENERAL_CARGO",
] as const;

export const DEFAULT_GST_PERCENT = 5;
export const LOGISTICS_GST_PERCENT = 18;
export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;
export const OTP_LENGTH = 6;
export const SUPPORT_STATUSES = ["OPEN", "IN_PROGRESS", "RESOLVED", "CLOSED"] as const;
export const SERVICE_TIMELINE_ORDER = [
  "BOOKING_CREATED",
  "ORDER_CONFIRMED",
  "PARTNER_ASSIGNED",
  "DRIVER_REACHED_PICKUP",
  "CARGO_PICKED_UP",
  "IN_TRANSIT",
  "NEARING_DESTINATION",
  "DELIVERED",
] as const;

