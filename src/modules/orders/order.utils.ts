import type { AddressDto } from "@flp/shared-types";
import type { Prisma } from "@prisma/client";

/** Snapshot kept on the order so later address edits never rewrite history. */
export function addressSnapshot(address: {
  label: string;
  contactName: string;
  contactPhone: string;
  line1: string;
  line2: string | null;
  landmark: string | null;
  city: string;
  state: string;
  pincode: string;
  country: string;
  latitude: number | null;
  longitude: number | null;
}): Prisma.InputJsonValue {
  return {
    label: address.label,
    contactName: address.contactName,
    contactPhone: address.contactPhone,
    line1: address.line1,
    line2: address.line2,
    landmark: address.landmark,
    city: address.city,
    state: address.state,
    pincode: address.pincode,
    country: address.country,
    latitude: address.latitude,
    longitude: address.longitude,
  } as Prisma.InputJsonValue;
}

export function addressFromSnapshot(snapshot: Prisma.JsonValue | null): Omit<AddressDto, "id" | "isDefault"> | null {
  if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) return null;
  const s = snapshot as Record<string, unknown>;
  if (typeof s.line1 !== "string" || typeof s.city !== "string") return null;
  return {
    label: String(s.label ?? "Delivery"),
    contactName: String(s.contactName ?? ""),
    contactPhone: String(s.contactPhone ?? ""),
    line1: String(s.line1),
    line2: (s.line2 as string | null) ?? null,
    landmark: (s.landmark as string | null) ?? null,
    city: String(s.city),
    state: String(s.state ?? ""),
    pincode: String(s.pincode ?? ""),
    country: String(s.country ?? "India"),
    latitude: (s.latitude as number | null) ?? null,
    longitude: (s.longitude as number | null) ?? null,
  };
}

export const ORDER_TRANSITIONS: Record<string, string[]> = {
  PENDING_PAYMENT: ["PLACED", "CANCELLED"],
  PLACED: ["CONFIRMED", "CANCELLED"],
  CONFIRMED: ["PROCESSING", "CANCELLED"],
  PROCESSING: ["PACKED", "CANCELLED"],
  PACKED: ["READY_FOR_DISPATCH"],
  READY_FOR_DISPATCH: ["DISPATCHED"],
  DISPATCHED: ["OUT_FOR_DELIVERY", "DELIVERED"],
  OUT_FOR_DELIVERY: ["DELIVERED"],
  DELIVERED: ["RETURN_REQUESTED"],
  RETURN_REQUESTED: ["RETURNED", "DELIVERED"],
  RETURNED: ["REFUNDED"],
  REFUNDED: [],
  CANCELLED: [],
};

export function assertOrderTransition(from: string, to: string): void {
  const allowed = ORDER_TRANSITIONS[from] ?? [];
  if (!allowed.includes(to)) {
    throw new Error(`Cannot move an order from ${from.replaceAll("_", " ").toLowerCase()} to ${to.replaceAll("_", " ").toLowerCase()}`);
  }
}
