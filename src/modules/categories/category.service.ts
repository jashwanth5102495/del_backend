import { prisma } from "../../config/prisma";
import { AppError } from "../../common/errors";
import { slugify, uniqueSlug } from "../../utils/slug";
import type { CategoryDto } from "@flp/shared-types";
import { recordAudit } from "../../middleware/audit";

export function toCategoryDto(row: {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  parentId: string | null;
  imageUrl: string | null;
  isActive: boolean;
  sortOrder: number;
  _count?: { products: number };
}): CategoryDto {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    description: row.description,
    parentId: row.parentId,
    imageUrl: row.imageUrl,
    isActive: row.isActive,
    sortOrder: row.sortOrder,
    productCount: row._count?.products,
  };
}

export const categoryService = {
  async list(activeOnly = true) {
    const rows = await prisma.productCategory.findMany({
      where: activeOnly ? { isActive: true } : {},
      include: { _count: { select: { products: { where: { deletedAt: null, status: "ACTIVE" } } } } },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    });
    return rows.map(toCategoryDto);
  },

  async get(id: string) {
    const row = await prisma.productCategory.findUnique({
      where: { id },
      include: { _count: { select: { products: true } }, children: { select: { id: true, name: true, slug: true } } },
    });
    if (!row) throw AppError.notFound("Category");
    return { ...toCategoryDto(row), children: row.children };
  },

  async create(input: {
    name: string;
    slug?: string;
    description?: string | null;
    parentId?: string | null;
    imageUrl?: string | null;
    isActive: boolean;
    sortOrder: number;
  }, userId?: string) {
    if (input.parentId) {
      const parent = await prisma.productCategory.findUnique({ where: { id: input.parentId } });
      if (!parent) throw AppError.validation("Parent category not found");
    }
    const slug = await uniqueSlug(input.slug ?? input.name, async (candidate) => {
      const existing = await prisma.productCategory.findUnique({ where: { slug: candidate } });
      return !!existing;
    });
    const created = await prisma.productCategory.create({
      data: {
        name: input.name,
        slug,
        description: input.description ?? null,
        parentId: input.parentId ?? null,
        imageUrl: input.imageUrl ?? null,
        isActive: input.isActive,
        sortOrder: input.sortOrder,
      },
      include: { _count: { select: { products: true } } },
    });
    await recordAudit({ action: "category.created", entityType: "ProductCategory", entityId: created.id, after: input, userId });
    return toCategoryDto(created);
  },

  async update(id: string, input: Record<string, unknown>, userId?: string) {
    const existing = await prisma.productCategory.findUnique({ where: { id } });
    if (!existing) throw AppError.notFound("Category");
    if (input.parentId === id) throw AppError.validation("A category cannot be its own parent");
    const data = { ...input } as Record<string, unknown>;
    if (typeof input.name === "string" && !input.slug) data.slug = slugify(input.name);
    const updated = await prisma.productCategory.update({
      where: { id },
      data: data as never,
      include: { _count: { select: { products: true } } },
    });
    await recordAudit({ action: "category.updated", entityType: "ProductCategory", entityId: id, before: existing, after: input, userId });
    return toCategoryDto(updated);
  },

  async remove(id: string, userId?: string) {
    const productCount = await prisma.product.count({ where: { categoryId: id, deletedAt: null } });
    if (productCount > 0) throw AppError.conflict("Move or archive the products in this category first");
    const childCount = await prisma.productCategory.count({ where: { parentId: id } });
    if (childCount > 0) throw AppError.conflict("Remove the sub-categories first");
    await prisma.productCategory.delete({ where: { id } });
    await recordAudit({ action: "category.deleted", entityType: "ProductCategory", entityId: id, userId });
    return { success: true };
  },
};
