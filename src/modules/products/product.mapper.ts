import type { Prisma } from "@prisma/client";
import type { PriceTier, ProductDto } from "@flp/shared-types";
import { tierForAccount } from "../pricing/pricing.service";
import type { AccountType } from "@flp/shared-types";

export const productInclude = {
  category: { select: { id: true, name: true, slug: true } },
  images: { orderBy: { sortOrder: "asc" } },
  prices: { where: { isActive: true }, orderBy: [{ tier: "asc" }, { minQty: "asc" }] },
  inventory: true,
} satisfies Prisma.ProductInclude;

export type ProductRecord = Prisma.ProductGetPayload<{ include: typeof productInclude }>;

const TIER_VISIBILITY: Record<PriceTier, PriceTier[]> = {
  RETAIL: ["RETAIL"],
  WHOLESALE: ["RETAIL", "WHOLESALE", "BULK"],
  BULK: ["RETAIL", "BULK", "WHOLESALE"],
  FACTORY: ["RETAIL", "WHOLESALE", "BULK", "FACTORY"],
};

export function toProductDto(product: ProductRecord, viewer: AccountType | null): ProductDto {
  const tier = viewer ? tierForAccount(viewer) : "RETAIL";
  const visibleTiers = TIER_VISIBILITY[tier];
  return {
    id: product.id,
    sku: product.sku,
    name: product.name,
    slug: product.slug,
    description: product.description,
    shortDescription: product.shortDescription,
    status: product.status,
    unit: product.unit,
    packSize: product.packSize,
    brand: product.brandName,
    grade: product.grade,
    gstPercent: product.gstPercent,
    minOrderQty: product.minOrderQty,
    maxOrderQty: product.maxOrderQty,
    isPerishable: product.isPerishable,
    shelfLifeDays: product.shelfLifeDays,
    categoryId: product.categoryId,
    category: product.category,
    images: product.images.map((image) => ({ id: image.id, url: image.url, alt: image.alt, sortOrder: image.sortOrder })),
    prices: product.prices
      .filter((price) => visibleTiers.includes(price.tier))
      .map((price) => ({
        id: price.id,
        tier: price.tier,
        currency: price.currency,
        unitPricePaise: price.unitPricePaise,
        minQty: price.minQty,
        maxQty: price.maxQty,
      })),
    availableQty: product.inventory.reduce((sum, inv) => sum + Math.max(0, inv.onHandQty - inv.reservedQty), 0),
    attributes: (product.attributes as Record<string, string> | null) ?? null,
  };
}
