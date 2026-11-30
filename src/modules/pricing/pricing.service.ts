import { prisma } from "../../config/prisma";
import { AppError } from "../../common/errors";
import { percentOf, distributeProportionally } from "../../common/money";
import { haversineKm, estimateDurationMinutes } from "../../utils/geo";
import { estimateRoute } from "../../integrations/maps";
import { settingsService } from "../settings/settings.service";
import type { AccountType, PriceTier } from "@flp/shared-types";

export interface PricedLine {
  productId: string;
  productName: string;
  sku: string;
  unit: string;
  quantity: number;
  unitPricePaise: number;
  tier: PriceTier;
  taxPercent: number;
  taxPaise: number;
  lineSubtotalPaise: number;
  lineTotalPaise: number;
}

export interface CartPricing {
  lines: PricedLine[];
  subtotalPaise: number;
  taxPaise: number;
  totalPaise: number;
}

export interface FreightQuoteInput {
  vehicleCategoryId: string;
  stops: { latitude: number; longitude: number; type?: string }[];
  weightKg: number;
  vehicleCount?: number;
  waitingHours?: number;
  requiresRefrigeration?: boolean;
}

export interface FreightQuote {
  distanceKm: number;
  durationMinutes: number;
  baseFarePaise: number;
  distanceFarePaise: number;
  weightFarePaise: number;
  loadingChargePaise: number;
  waitingChargePaise: number;
  platformFeePaise: number;
  subtotalPaise: number;
  taxPaise: number;
  totalPaise: number;
  platformCommissionPaise: number;
  partnerEarningPaise: number;
  commissionPercent: number;
  gstPercent: number;
  routeSource: "google" | "straight-line-estimate";
}

/** Account type determines which price tier a customer buys at. */
export function tierForAccount(accountType: AccountType): PriceTier {
  switch (accountType) {
    case "BUSINESS":
      return "WHOLESALE";
    case "FACTORY":
      return "FACTORY";
    default:
      return "RETAIL";
  }
}

const TIER_FALLBACK: Record<PriceTier, PriceTier[]> = {
  RETAIL: ["RETAIL"],
  WHOLESALE: ["WHOLESALE", "BULK", "RETAIL"],
  BULK: ["BULK", "WHOLESALE", "RETAIL"],
  FACTORY: ["FACTORY", "BULK", "WHOLESALE", "RETAIL"],
};

/**
 * Resolves the unit price for a quantity, honouring tier and quantity slabs.
 * Never guesses: throws when a product has no usable price for the buyer.
 */
export function selectPrice(
  prices: { tier: string; unitPricePaise: number; minQty: number; maxQty: number | null; isActive?: boolean }[],
  accountType: AccountType,
  quantity: number,
): { unitPricePaise: number; tier: PriceTier } {
  const active = prices.filter((p) => p.isActive !== false);
  for (const tier of TIER_FALLBACK[tierForAccount(accountType)]) {
    const slabs = active
      .filter((p) => p.tier === tier)
      .sort((a, b) => b.minQty - a.minQty);
    const match = slabs.find((s) => quantity >= s.minQty && (s.maxQty === null || quantity <= s.maxQty));
    if (match) return { unitPricePaise: match.unitPricePaise, tier };
  }
  throw AppError.unprocessable("This product is not priced for your account. Please contact sales.");
}

export const pricingService = {
  selectPrice,

  async priceCartItems(
    items: { productId: string; quantity: number }[],
    accountType: AccountType,
  ): Promise<CartPricing> {
    if (items.length === 0) return { lines: [], subtotalPaise: 0, taxPaise: 0, totalPaise: 0 };
    const products = await prisma.product.findMany({
      where: { id: { in: items.map((i) => i.productId) }, deletedAt: null },
      include: {
        prices: { where: { isActive: true } },
        category: { select: { name: true } },
      },
    });
    const productMap = new Map(products.map((p) => [p.id, p]));

    const lines: PricedLine[] = items.map((item) => {
      const product = productMap.get(item.productId);
      if (!product) throw AppError.notFound("Product");
      if (product.status !== "ACTIVE") throw AppError.unprocessable(`${product.name} is not available`);
      if (item.quantity < product.minOrderQty) {
        throw AppError.unprocessable(`Minimum order quantity for ${product.name} is ${product.minOrderQty} ${product.unit}`);
      }
      if (product.maxOrderQty && item.quantity > product.maxOrderQty) {
        throw AppError.unprocessable(`Maximum order quantity for ${product.name} is ${product.maxOrderQty} ${product.unit}`);
      }
      const { unitPricePaise, tier } = selectPrice(product.prices, accountType, item.quantity);
      const lineSubtotalPaise = unitPricePaise * item.quantity;
      const taxPaise = percentOf(lineSubtotalPaise, product.gstPercent);
      return {
        productId: product.id,
        productName: product.name,
        sku: product.sku,
        unit: product.unit,
        quantity: item.quantity,
        unitPricePaise,
        tier,
        taxPercent: product.gstPercent,
        taxPaise,
        lineSubtotalPaise,
        lineTotalPaise: lineSubtotalPaise + taxPaise,
      };
    });

    const subtotalPaise = lines.reduce((sum, line) => sum + line.lineSubtotalPaise, 0);
    const taxPaise = lines.reduce((sum, line) => sum + line.taxPaise, 0);
    return { lines, subtotalPaise, taxPaise, totalPaise: subtotalPaise + taxPaise };
  },

  /**
   * Freight pricing: vehicle base fare + per-km + per-kg + loading + waiting,
   * platform fee, GST and commission. Rates come from the VehicleCategory row,
   * which admins maintain, so no pricing rule is hardcoded.
   */
  async quoteFreight(input: FreightQuoteInput): Promise<FreightQuote> {
    if (input.stops.length < 2) throw AppError.validation("At least two stops are required to price a trip");
    const category = await prisma.vehicleCategory.findUnique({ where: { id: input.vehicleCategoryId } });
    if (!category || !category.isActive) throw AppError.notFound("Truck category");

    const config = await settingsService.getConfig();

    const first = input.stops[0]!;
    const last = input.stops[input.stops.length - 1]!;
    const route = await estimateRoute(
      { latitude: first.latitude, longitude: first.longitude },
      { latitude: last.latitude, longitude: last.longitude },
    );

    // Multi-stop distance: sum of legs, using straight-line detour for intermediate stops.
    let distanceKm = route.distanceKm;
    if (input.stops.length > 2) {
      let legSum = 0;
      for (let i = 1; i < input.stops.length; i += 1) {
        legSum += haversineKm(input.stops[i - 1]!, input.stops[i]!) * 1.3;
      }
      distanceKm = Math.round(legSum * 10) / 10;
    }
    const durationMinutes = Math.max(
      route.durationMinutes,
      estimateDurationMinutes(distanceKm),
      15 * (input.stops.length - 1),
    );

    const vehicleCount = Math.max(1, input.vehicleCount ?? 1);
    const baseFarePaise = category.baseFarePaise * vehicleCount;
    const distanceFarePaise = Math.round(category.perKmPaise * distanceKm) * vehicleCount;
    const weightFarePaise = Math.round(category.perKgPaise * input.weightKg);
    const loadingChargePaise = category.loadingChargePaise * vehicleCount;
    const waitingChargePaise = Math.round(category.waitingChargePerHourPaise * Math.max(0, input.waitingHours ?? 0));
    const refrigerationSurcharge = input.requiresRefrigeration && !category.isRefrigerated ? percentOf(baseFarePaise + distanceFarePaise, 10) : 0;

    const subtotalRaw =
      baseFarePaise + distanceFarePaise + weightFarePaise + loadingChargePaise + waitingChargePaise + refrigerationSurcharge;
    const minimumApplied = Math.max(subtotalRaw, category.minimumFarePaise * vehicleCount);
    const platformFeePaise = config.platformFeePaise;
    const taxable = minimumApplied + platformFeePaise;
    const taxPaise = percentOf(taxable, config.logisticsGstPercent);
    const totalPaise = taxable + taxPaise;
    const platformCommissionPaise = percentOf(minimumApplied, config.commissionPercent);
    const partnerEarningPaise = Math.max(0, minimumApplied - platformCommissionPaise);

    return {
      distanceKm,
      durationMinutes,
      baseFarePaise,
      distanceFarePaise,
      weightFarePaise,
      loadingChargePaise,
      waitingChargePaise,
      platformFeePaise,
      subtotalPaise: taxable,
      taxPaise,
      totalPaise,
      platformCommissionPaise,
      partnerEarningPaise,
      commissionPercent: config.commissionPercent,
      gstPercent: config.logisticsGstPercent,
      routeSource: route.source,
    };
  },

  async getVehiclePricing(categoryId: string) {
    const category = await prisma.vehicleCategory.findUnique({ where: { id: categoryId } });
    if (!category) throw AppError.notFound("Truck category");
    return category;
  },

  async updateVehiclePricing(categoryId: string, input: Record<string, number>, userId: string) {
    const category = await prisma.vehicleCategory.update({ where: { id: categoryId }, data: input });
    const { recordAudit } = await import("../../middleware/audit");
    await recordAudit({ action: "pricing.vehicle_update", entityType: "VehicleCategory", entityId: categoryId, after: input, userId });
    return category;
  },

  async listVehicleCategories(activeOnly = true) {
    return prisma.vehicleCategory.findMany({
      where: activeOnly ? { isActive: true } : {},
      orderBy: { sortOrder: "asc" },
    });
  },

  /** Splits an order-level tax total across lines for invoice accuracy. */
  splitTaxAcrossLines(totalTaxPaise: number, lines: { lineSubtotalPaise: number }[]): number[] {
    return distributeProportionally(totalTaxPaise, lines.map((l) => l.lineSubtotalPaise));
  },
};
