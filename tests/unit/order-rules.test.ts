import { describe, expect, it } from "vitest";
import { calculateRefundRemaining, canFulfil, transitionAllowed } from "../../src/modules/orders/order.rules";

describe("order fulfilment rules", () => {
  it("allows dispatch only after packing", () => {
    expect(transitionAllowed("PACKED", "READY_FOR_DISPATCH")).toBe(true);
    expect(transitionAllowed("PROCESSING", "DISPATCHED")).toBe(false);
  });

  it("computes refundable balance", () => {
    expect(calculateRefundRemaining(10000, 2500)).toBe(7500);
    expect(calculateRefundRemaining(10000, 10000)).toBe(0);
  });

  it("detects insufficient stock", () => {
    expect(canFulfil(10, 7, 3)).toBe(true);
    expect(canFulfil(10, 8, 3)).toBe(false);
  });
});
