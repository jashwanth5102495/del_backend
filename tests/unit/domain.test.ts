import { describe, expect, it } from "vitest";
import { haversineKm, estimateRoadDistanceKm, estimateEtaMinutes, isValidCoordinate, bearing } from "../../src/utils/geo";
import { computeGst, gstStateCode } from "../../src/utils/gst";
import { distributeProportionally, percentOf, rupeesToPaise, formatPaise } from "../../src/common/money";
import { selectPrice, tierForAccount } from "../../src/modules/pricing/pricing.service";
import { assertOrderTransition, addressSnapshot, addressFromSnapshot } from "../../src/modules/orders/order.utils";

const bengaluru = { latitude: 12.9716, longitude: 77.5946 };
const mysuru = { latitude: 12.2958, longitude: 76.6394 };

describe("geo", () => {
  it("computes the great-circle distance between two cities", () => {
    const distance = haversineKm(bengaluru, mysuru);
    expect(distance).toBeGreaterThan(120);
    expect(distance).toBeLessThan(160);
  });

  it("estimates road distance above the straight-line distance", () => {
    expect(estimateRoadDistanceKm(bengaluru, mysuru)).toBeGreaterThan(haversineKm(bengaluru, mysuru));
  });

  it("returns an ETA only when both points exist", () => {
    expect(estimateEtaMinutes(bengaluru, mysuru)?.etaMinutes).toBeGreaterThan(60);
    expect(estimateEtaMinutes(null, mysuru)).toBeNull();
  });

  it("rejects invalid coordinates", () => {
    expect(isValidCoordinate(0, 0)).toBe(false);
    expect(isValidCoordinate(91, 10)).toBe(false);
    expect(isValidCoordinate(12.9, 77.6)).toBe(true);
  });

  it("computes a northbound bearing", () => {
    expect(bearing({ latitude: 0, longitude: 0 }, { latitude: 1, longitude: 0 })).toBeCloseTo(0, 1);
  });
});

describe("GST", () => {
  it("splits intra-state tax into CGST and SGST", () => {
    const gst = computeGst(100000, 5, false);
    expect(gst.totalTaxPaise).toBe(5000);
    expect(gst.cgstPaise + gst.sgstPaise).toBe(5000);
    expect(gst.igstPaise).toBe(0);
  });

  it("uses IGST for inter-state supply", () => {
    const gst = computeGst(100000, 18, true);
    expect(gst.igstPaise).toBe(18000);
    expect(gst.cgstPaise).toBe(0);
  });

  it("extracts the state code from a GSTIN", () => {
    expect(gstStateCode("29ABCDE1234F1Z5")).toBe("29");
    expect(gstStateCode("invalid")).toBeNull();
  });
});

describe("money", () => {
  it("converts rupees and paise exactly", () => {
    expect(rupeesToPaise(199.99)).toBe(19999);
    expect(percentOf(19999, 5)).toBe(1000);
  });

  it("distributes a total without losing paise", () => {
    const parts = distributeProportionally(100, [1, 1, 1]);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(100);
  });

  it("formats INR amounts", () => {
    expect(formatPaise(125000)).toContain("1,250");
  });
});

describe("pricing tiers", () => {
  const prices = [
    { tier: "RETAIL", unitPricePaise: 10000, minQty: 1, maxQty: null },
    { tier: "WHOLESALE", unitPricePaise: 9000, minQty: 10, maxQty: null },
    { tier: "BULK", unitPricePaise: 8500, minQty: 50, maxQty: null },
    { tier: "FACTORY", unitPricePaise: 8000, minQty: 100, maxQty: null },
  ];

  it("maps account types to price tiers", () => {
    expect(tierForAccount("INDIVIDUAL")).toBe("RETAIL");
    expect(tierForAccount("BUSINESS")).toBe("WHOLESALE");
    expect(tierForAccount("FACTORY")).toBe("FACTORY");
  });

  it("honours quantity slabs", () => {
    expect(selectPrice(prices, "BUSINESS", 5).unitPricePaise).toBe(10000);
    expect(selectPrice(prices, "BUSINESS", 12).unitPricePaise).toBe(9000);
    expect(selectPrice(prices, "FACTORY", 120).unitPricePaise).toBe(8000);
  });

  it("throws when no price is available", () => {
    expect(() => selectPrice([], "BUSINESS", 1)).toThrowError();
  });
});

describe("order state machine", () => {
  it("allows valid transitions", () => {
    expect(() => assertOrderTransition("PLACED", "CONFIRMED")).not.toThrow();
    expect(() => assertOrderTransition("DELIVERED", "RETURN_REQUESTED")).not.toThrow();
  });

  it("blocks invalid transitions", () => {
    expect(() => assertOrderTransition("DELIVERED", "PLACED")).toThrowError();
    expect(() => assertOrderTransition("CANCELLED", "PLACED")).toThrowError();
  });

  it("round-trips the address snapshot", () => {
    const snapshot = addressSnapshot({
      label: "Home",
      contactName: "Test",
      contactPhone: "9876543210",
      line1: "1 Main Road",
      line2: null,
      landmark: null,
      city: "Bengaluru",
      state: "Karnataka",
      pincode: "560001",
      country: "India",
      latitude: 12.9,
      longitude: 77.6,
    });
    const parsed = addressFromSnapshot(snapshot as never);
    expect(parsed?.city).toBe("Bengaluru");
    expect(parsed?.latitude).toBe(12.9);
  });
});
