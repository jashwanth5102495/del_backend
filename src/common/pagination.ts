import type { Prisma } from "@prisma/client";
import type { PageMeta } from "@flp/shared-types";
import { paginationSchema } from "@flp/shared-validation";

export interface PaginationArgs {
  page: number;
  pageSize: number;
  skip: number;
  take: number;
  search?: string;
  sortBy?: string;
  sortOrder: "asc" | "desc";
  from?: Date;
  to?: Date;
}

export function parsePagination(query: unknown): PaginationArgs {
  const parsed = paginationSchema.parse(query ?? {});
  return {
    page: parsed.page,
    pageSize: parsed.pageSize,
    skip: (parsed.page - 1) * parsed.pageSize,
    take: parsed.pageSize,
    search: parsed.search,
    sortBy: parsed.sortBy,
    sortOrder: parsed.sortOrder,
    from: parsed.from ? new Date(parsed.from) : undefined,
    to: parsed.to ? new Date(parsed.to) : undefined,
  };
}

export function buildMeta(page: number, pageSize: number, total: number): PageMeta {
  return {
    page,
    pageSize,
    total,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  };
}

/** Restricts sortBy to an allow-list so it can be safely used in orderBy. */
export function safeOrderBy(
  sortBy: string | undefined,
  sortOrder: "asc" | "desc",
  allowed: string[],
  fallback: string,
): Record<string, Prisma.SortOrder> {
  const field = sortBy && allowed.includes(sortBy) ? sortBy : fallback;
  return { [field]: sortOrder };
}

export function dateRangeWhere(from?: Date, to?: Date): { gte?: Date; lte?: Date } | undefined {
  if (!from && !to) return undefined;
  return {
    ...(from ? { gte: from } : {}),
    ...(to ? { lte: to } : {}),
  };
}
