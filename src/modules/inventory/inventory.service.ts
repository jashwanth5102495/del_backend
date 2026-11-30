import { prisma } from "../../config/prisma";
import { AppError } from "../../common/errors";
import { recordAudit } from "../../middleware/audit";

export const inventoryService = {
  async list(params: { warehouseId?: string; search?: string; lowStock?: boolean; page: number; pageSize: number }) {
    const where = {
      ...(params.warehouseId ? { warehouseId: params.warehouseId } : {}),
      ...(params.search
        ? { product: { OR: [{ name: { contains: params.search, mode: "insensitive" as const } }, { sku: { contains: params.search, mode: "insensitive" as const } }] } }
        : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.inventory.findMany({
        where,
        include: {
          product: { select: { id: true, name: true, sku: true, unit: true } },
          warehouse: { select: { id: true, name: true, code: true } },
          batches: { orderBy: { receivedAt: "desc" }, take: 3 },
        },
        orderBy: { updatedAt: "desc" },
        skip: (params.page - 1) * params.pageSize,
        take: params.pageSize,
      }),
      prisma.inventory.count({ where }),
    ]);
    const filtered = params.lowStock ? rows.filter((r) => r.onHandQty - r.reservedQty <= r.reorderLevel) : rows;
    return { items: filtered, total: params.lowStock ? filtered.length : total };
  },

  async lowStock() {
    const rows = await prisma.inventory.findMany({
      include: { product: { select: { id: true, name: true, sku: true, unit: true, minOrderQty: true } }, warehouse: { select: { id: true, name: true } } },
      orderBy: { onHandQty: "asc" },
      take: 200,
    });
    return rows
      .filter((row) => row.onHandQty - row.reservedQty <= row.reorderLevel)
      .map((row) => ({
        id: row.id,
        warehouse: row.warehouse.name,
        product: row.product.name,
        sku: row.product.sku,
        unit: row.product.unit,
        onHandQty: row.onHandQty,
        reservedQty: row.reservedQty,
        availableQty: row.onHandQty - row.reservedQty,
        reorderLevel: row.reorderLevel,
      }));
  },

  async receive(input: {
    warehouseId: string;
    productId: string;
    quantity: number;
    batchNumber?: string | null;
    expiresAt?: string | null;
    unitCostPaise?: number | null;
    note?: string;
  }, userId: string) {
    const [warehouse, product] = await Promise.all([
      prisma.warehouse.findUnique({ where: { id: input.warehouseId } }),
      prisma.product.findUnique({ where: { id: input.productId } }),
    ]);
    if (!warehouse) throw AppError.notFound("Warehouse");
    if (!product) throw AppError.notFound("Product");

    return prisma.$transaction(async (tx) => {
      const inventory = await tx.inventory.upsert({
        where: { warehouseId_productId: { warehouseId: input.warehouseId, productId: input.productId } },
        create: { warehouseId: input.warehouseId, productId: input.productId, onHandQty: input.quantity },
        update: { onHandQty: { increment: input.quantity } },
      });
      if (input.batchNumber) {
        await tx.inventoryBatch.create({
          data: {
            inventoryId: inventory.id,
            batchNumber: input.batchNumber,
            quantity: input.quantity,
            expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
            unitCostPaise: input.unitCostPaise ?? null,
          },
        });
      }
      await tx.stockMovement.create({
        data: {
          inventoryId: inventory.id,
          type: "RECEIPT",
          quantity: input.quantity,
          referenceType: "MANUAL_RECEIPT",
          note: input.note ?? null,
          createdByUserId: userId,
        },
      });
      return inventory;
    });
  },

  async transfer(input: { fromWarehouseId: string; toWarehouseId: string; productId: string; quantity: number; note?: string }, userId: string) {
    if (input.fromWarehouseId === input.toWarehouseId) throw AppError.validation("Source and destination warehouses must differ");
    const source = await prisma.inventory.findUnique({
      where: { warehouseId_productId: { warehouseId: input.fromWarehouseId, productId: input.productId } },
    });
    if (!source) throw AppError.notFound("Stock in the source warehouse");
    if (source.onHandQty - source.reservedQty < input.quantity) {
      throw AppError.unprocessable("Not enough unreserved stock for this transfer");
    }

    return prisma.$transaction(async (tx) => {
      await tx.inventory.update({ where: { id: source.id }, data: { onHandQty: { decrement: input.quantity } } });
      await tx.stockMovement.create({
        data: { inventoryId: source.id, type: "TRANSFER_OUT", quantity: input.quantity, note: input.note ?? null, createdByUserId: userId },
      });
      const destination = await tx.inventory.upsert({
        where: { warehouseId_productId: { warehouseId: input.toWarehouseId, productId: input.productId } },
        create: { warehouseId: input.toWarehouseId, productId: input.productId, onHandQty: input.quantity },
        update: { onHandQty: { increment: input.quantity } },
      });
      await tx.stockMovement.create({
        data: { inventoryId: destination.id, type: "TRANSFER_IN", quantity: input.quantity, note: input.note ?? null, createdByUserId: userId },
      });
      await recordAudit({ action: "inventory.transfer", entityType: "Inventory", entityId: destination.id, after: input, userId });
      return destination;
    });
  },

  async adjust(inventoryId: string, newOnHandQty: number, reason: string, userId: string) {
    if (newOnHandQty < 0) throw AppError.validation("Stock cannot be negative");
    const inventory = await prisma.inventory.findUnique({ where: { id: inventoryId } });
    if (!inventory) throw AppError.notFound("Inventory");
    if (newOnHandQty < inventory.reservedQty) throw AppError.unprocessable("Stock cannot go below the reserved quantity");
    return prisma.$transaction(async (tx) => {
      const updated = await tx.inventory.update({ where: { id: inventoryId }, data: { onHandQty: newOnHandQty } });
      await tx.stockMovement.create({
        data: {
          inventoryId,
          type: "ADJUSTMENT",
          quantity: newOnHandQty - inventory.onHandQty,
          note: reason,
          createdByUserId: userId,
        },
      });
      await recordAudit({ action: "inventory.adjustment", entityType: "Inventory", entityId: inventoryId, before: { onHandQty: inventory.onHandQty }, after: { onHandQty: newOnHandQty, reason }, userId });
      return updated;
    });
  },

  async movements(params: { productId?: string; warehouseId?: string; page: number; pageSize: number }) {
    const where = {
      ...(params.productId ? { inventory: { productId: params.productId } } : {}),
      ...(params.warehouseId ? { inventory: { warehouseId: params.warehouseId } } : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.stockMovement.findMany({
        where,
        include: { inventory: { include: { product: { select: { name: true, sku: true, unit: true } }, warehouse: { select: { name: true } } } } },
        orderBy: { createdAt: "desc" },
        skip: (params.page - 1) * params.pageSize,
        take: params.pageSize,
      }),
      prisma.stockMovement.count({ where }),
    ]);
    return { items: rows, total };
  },

  async summary() {
    const rows = await prisma.inventory.findMany({ select: { onHandQty: true, reservedQty: true, reorderLevel: true } });
    const totalOnHand = rows.reduce((sum, r) => sum + r.onHandQty, 0);
    const totalReserved = rows.reduce((sum, r) => sum + r.reservedQty, 0);
    const lowStockCount = rows.filter((r) => r.onHandQty - r.reservedQty <= r.reorderLevel).length;
    return { totalOnHand, totalReserved, available: totalOnHand - totalReserved, skusTracked: rows.length, lowStockCount };
  },
};
