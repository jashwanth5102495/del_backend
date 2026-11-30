import { prisma } from "../../config/prisma";
import { AppError } from "../../common/errors";
import { slugify, uniqueSlug } from "../../utils/slug";
import { productInclude, toProductDto } from "./product.mapper";
import { recordAudit } from "../../middleware/audit";
import type { AccountType, ProductStatus } from "@flp/shared-types";
import type { Prisma } from "@prisma/client";

export const productService = {
  async list(params: {
    page: number;
    pageSize: number;
    search?: string;
    categoryId?: string;
    status?: string;
    viewer: AccountType | null;
    isStaff: boolean;
    sortBy?: string;
    sortOrder: "asc" | "desc";
    includeArchived?: boolean;
  }) {
    const where: Prisma.ProductWhereInput = {
      deletedAt: null,
      ...(params.isStaff && params.status ? { status: params.status as ProductStatus } : {}),
      ...(!params.isStaff ? { status: "ACTIVE" } : {}),
      ...(params.includeArchived ? {} : {}),
      ...(params.categoryId ? { categoryId: params.categoryId } : {}),
      ...(params.search
        ? {
            OR: [
              { name: { contains: params.search, mode: "insensitive" } },
              { sku: { contains: params.search, mode: "insensitive" } },
              { brandName: { contains: params.search, mode: "insensitive" } },
              { description: { contains: params.search, mode: "insensitive" } },
            ],
          }
        : {}),
    };

    const orderBy: Prisma.ProductOrderByWithRelationInput =
      params.sortBy === "name"
        ? { name: params.sortOrder }
        : params.sortBy === "createdAt"
          ? { createdAt: params.sortOrder }
          : { createdAt: "desc" };

    const [rows, total] = await Promise.all([
      prisma.product.findMany({
        where,
        include: productInclude,
        orderBy,
        skip: (params.page - 1) * params.pageSize,
        take: params.pageSize,
      }),
      prisma.product.count({ where }),
    ]);
    return { items: rows.map((row) => toProductDto(row, params.viewer)), total };
  },

  async get(id: string, viewer: AccountType | null, isStaff: boolean) {
    const product = await prisma.product.findFirst({ where: { id, deletedAt: null }, include: productInclude });
    if (!product) throw AppError.notFound("Product");
    if (!isStaff && product.status !== "ACTIVE") throw AppError.notFound("Product");
    return toProductDto(product, viewer);
  },

  async create(input: {
    name: string;
    sku: string;
    description: string;
    shortDescription?: string | null;
    categoryId: string;
    unit: string;
    packSize?: string | null;
    brand?: string | null;
    grade?: string | null;
    gstPercent: number;
    minOrderQty: number;
    maxOrderQty?: number | null;
    isPerishable: boolean;
    shelfLifeDays?: number | null;
    status: "DRAFT" | "ACTIVE" | "INACTIVE" | "ARCHIVED";
    images: { url: string; alt?: string | null; sortOrder: number }[];
    prices: { tier: "RETAIL" | "WHOLESALE" | "BULK" | "FACTORY"; unitPricePaise: number; minQty: number; maxQty?: number | null; currency: string }[];
    attributes?: Record<string, string> | null;
  }, userId: string) {
    const category = await prisma.productCategory.findUnique({ where: { id: input.categoryId } });
    if (!category) throw AppError.validation("Category not found");

    const slug = await uniqueSlug(input.name, async (candidate) => !!(await prisma.product.findUnique({ where: { slug: candidate } })));
    const product = await prisma.product.create({
      data: {
        name: input.name,
        sku: input.sku.toUpperCase(),
        slug,
        description: input.description,
        shortDescription: input.shortDescription ?? null,
        categoryId: input.categoryId,
        unit: input.unit,
        packSize: input.packSize ?? null,
        brandName: input.brand ?? null,
        grade: input.grade ?? null,
        gstPercent: input.gstPercent,
        minOrderQty: input.minOrderQty,
        maxOrderQty: input.maxOrderQty ?? null,
        isPerishable: input.isPerishable,
        shelfLifeDays: input.shelfLifeDays ?? null,
        status: input.status,
        attributes: (input.attributes ?? null) as never,
        createdByUserId: userId,
        images: { create: input.images.map((image) => ({ url: image.url, alt: image.alt ?? null, sortOrder: image.sortOrder })) },
        prices: {
          create: input.prices.map((price) => ({
            tier: price.tier,
            unitPricePaise: price.unitPricePaise,
            minQty: price.minQty,
            maxQty: price.maxQty ?? null,
            currency: price.currency,
          })),
        },
      },
      include: productInclude,
    });
    await recordAudit({ action: "product.created", entityType: "Product", entityId: product.id, after: { sku: product.sku, name: product.name }, userId });
    return toProductDto(product, null);
  },

  async update(id: string, input: Record<string, unknown>, userId: string) {
    const existing = await prisma.product.findUnique({ where: { id } });
    if (!existing) throw AppError.notFound("Product");

    const { prices, images, brand, ...rest } = input as {
      prices?: { tier: "RETAIL" | "WHOLESALE" | "BULK" | "FACTORY"; unitPricePaise: number; minQty: number; maxQty?: number | null; currency: string }[];
      images?: { url: string; alt?: string | null; sortOrder: number }[];
      brand?: string | null;
      [key: string]: unknown;
    };

    const product = await prisma.$transaction(async (tx) => {
      if (prices) {
        await tx.productPrice.deleteMany({ where: { productId: id } });
        await tx.productPrice.createMany({
          data: prices.map((price) => ({
            productId: id,
            tier: price.tier,
            unitPricePaise: price.unitPricePaise,
            minQty: price.minQty,
            maxQty: price.maxQty ?? null,
            currency: price.currency,
          })),
        });
      }
      if (images) {
        await tx.productImage.deleteMany({ where: { productId: id } });
        if (images.length > 0) {
          await tx.productImage.createMany({
            data: images.map((image) => ({ productId: id, url: image.url, alt: image.alt ?? null, sortOrder: image.sortOrder })),
          });
        }
      }
      const data: Prisma.ProductUpdateInput = { ...(rest as Prisma.ProductUpdateInput) };
      if (brand !== undefined) data.brandName = brand;
      if (typeof rest.name === "string" && rest.name !== existing.name) {
        data.slug = await uniqueSlug(rest.name, async (candidate) => {
          const found = await tx.product.findUnique({ where: { slug: candidate } });
          return !!found && found.id !== id;
        });
      }
      if (typeof rest.sku === "string") data.sku = rest.sku.toUpperCase();
      return tx.product.update({ where: { id }, data, include: productInclude });
    });

    await recordAudit({ action: "product.updated", entityType: "Product", entityId: id, before: { status: existing.status }, after: { status: product.status }, userId });
    return toProductDto(product, null);
  },

  async archive(id: string, userId: string) {
    const product = await prisma.product.update({ where: { id }, data: { status: "ARCHIVED", deletedAt: new Date() } });
    await recordAudit({ action: "product.archived", entityType: "Product", entityId: id, before: { status: "ACTIVE" }, after: { status: product.status }, userId });
    return { success: true };
  },

  async updatePrice(productId: string, priceId: string, data: { unitPricePaise?: number; minQty?: number; maxQty?: number | null; isActive?: boolean }, userId: string) {
    const price = await prisma.productPrice.findFirst({ where: { id: priceId, productId } });
    if (!price) throw AppError.notFound("Price");
    const updated = await prisma.productPrice.update({ where: { id: priceId }, data });
    await recordAudit({ action: "product.price_updated", entityType: "ProductPrice", entityId: priceId, after: data, userId });
    return updated;
  },
};
