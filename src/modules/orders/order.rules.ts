/**
 * Pure helpers used by the order service, extracted so they can be unit tested
 * without a database.
 */
export function transitionAllowed(from: string, to: string): boolean {
  const allowed: Record<string, string[]> = {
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
  return (allowed[from] ?? []).includes(to);
}

export function calculateRefundRemaining(paidPaise: number, refundedPaise: number): number {
  return Math.max(0, paidPaise - refundedPaise);
}

export function canFulfil(onHand: number, reserved: number, requested: number): boolean {
  return Math.max(0, onHand - reserved) >= requested;
}
