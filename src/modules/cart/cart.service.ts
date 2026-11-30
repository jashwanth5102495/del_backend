import { prisma } from "../../config/prisma";
import { AppError } from "../../common/errors";
import { pricingService } from "../pricing/pricing.service";
import { evaluateCoupon } from "../promotions/coupon.service";
import { percentOf } from "../../common/money";
import type { AccountType, CartDto, CartItemDto, OrderType } from "@flp/shared-types";

export function orderTypeFor(accountType: AccountType): OrderType {
  if (accountType === "BUSINESS") return "B2B";
  if (accountType === "FACTORY") return "FACTORY";
  return "B2C";
}

async function ensureCart(userId: string, accountType: AccountType) {
  return prisma.cart.upsert({
    where: { userId },
    create: { userId, accountType },
    update: { accountType },
  });
}

async function buildCartDto(userId: string, accountType: AccountType): Promise<CartDto> {
  const cart = await prisma.cart.findUnique({
    where: { userId },
    include: {
      items: { include: { product: { include: { images: { orderBy: { sortOrder: "asc" }, take: 1 }, prices: true } } } },
    },
  });

  if (!cart || cart.items.length === 0) {
    return { id: cart?.id ?? "", items: [], subtotalPaise: 0, taxPaise: 0, totalPaise: 0, itemCount: 0, couponCode: null };
  }

  const pricing = await pricingService.priceCartItems(
    cart.items.map((i) => ({ productId: i.productId, quantity: i.quantity })),
    accountType,
  );

  const items: CartItemDto[] = cart.items.map((item) => {
    const priced = pricing.lines.find((line) => line.productId === item.productId);
    if (!priced) throw AppError.internal("Cart pricing mismatch");
    return {
      id: item.id,
      productId: item.productId,
      productName: item.product.name,
      imageUrl: item.product.images[0]?.url ?? null,
      quantity: item.quantity,
      unitPricePaise: priced.unitPricePaise,
      lineTotalPaise: priced.lineTotalPaise,
      unit: item.product.unit,
      minOrderQty: item.product.minOrderQty,
    };
  });

  let discountPaise = 0;
  if (cart.couponCode) {
    try {
      const coupon = await evaluateCoupon({
        code: cart.couponCode,
        userId,
        subtotalPaise: pricing.subtotalPaise,
        orderType: orderTypeFor(accountType),
      });
      discountPaise = coupon.discountPaise;
    } catch {
      // An expired coupon should not block the cart; it is simply not applied.
      discountPaise = 0;
    }
  }

  const taxable = Math.max(0, pricing.subtotalPaise - discountPaise);
  const taxPaise = pricing.lines.reduce((sum, line) => {
    const lineShare = pricing.subtotalPaise > 0 ? line.lineSubtotalPaise / pricing.subtotalPaise : 0;
    const discountedLine = line.lineSubtotalPaise - Math.round(discountPaise * lineShare);
    return sum + percentOf(discountedLine, line.taxPercent);
  }, 0);

  return {
    id: cart.id,
    items,
    subtotalPaise: pricing.subtotalPaise,
    taxPaise,
    totalPaise: taxable + taxPaise,
    itemCount: items.reduce((sum, i) => sum + i.quantity, 0),
    couponCode: cart.couponCode,
  };
}

export const cartService = {
  async get(userId: string, accountType: AccountType) {
    await ensureCart(userId, accountType);
    return buildCartDto(userId, accountType);
  },

  async addItem(userId: string, accountType: AccountType, productId: string, quantity: number) {
    const product = await prisma.product.findFirst({
      where: { id: productId, deletedAt: null },
      include: { prices: true, inventory: true },
    });
    if (!product) throw AppError.notFound("Product");
    if (product.status !== "ACTIVE") throw AppError.unprocessable("This product is not available for purchase");
    if (quantity < product.minOrderQty) {
      throw AppError.unprocessable(`Minimum order quantity is ${product.minOrderQty} ${product.unit}`);
    }
    const available = product.inventory.reduce((sum, inv) => sum + Math.max(0, inv.onHandQty - inv.reservedQty), 0);
    if (available > 0 && quantity > available) {
      throw AppError.unprocessable(`Only ${available} ${product.unit} available right now`);
    }

    const cart = await ensureCart(userId, accountType);
    const existing = await prisma.cartItem.findUnique({ where: { cartId_productId: { cartId: cart.id, productId } } });
    const nextQty = (existing?.quantity ?? 0) + quantity;
    const price = pricingService.selectPrice(product.prices, accountType, nextQty);

    await prisma.cartItem.upsert({
      where: { cartId_productId: { cartId: cart.id, productId } },
      create: { cartId: cart.id, productId, quantity: nextQty, unitPricePaise: price.unitPricePaise },
      update: { quantity: nextQty, unitPricePaise: price.unitPricePaise },
    });
    return buildCartDto(userId, accountType);
  },

  async updateItem(userId: string, accountType: AccountType, itemId: string, quantity: number) {
    const item = await prisma.cartItem.findFirst({ where: { id: itemId, cart: { userId } }, include: { product: { include: { prices: true } } } });
    if (!item) throw AppError.notFound("Cart item");
    if (quantity < item.product.minOrderQty) {
      throw AppError.unprocessable(`Minimum order quantity is ${item.product.minOrderQty} ${item.product.unit}`);
    }
    const price = pricingService.selectPrice(item.product.prices, accountType, quantity);
    await prisma.cartItem.update({ where: { id: itemId }, data: { quantity, unitPricePaise: price.unitPricePaise } });
    return buildCartDto(userId, accountType);
  },

  async removeItem(userId: string, accountType: AccountType, itemId: string) {
    const deleted = await prisma.cartItem.deleteMany({ where: { id: itemId, cart: { userId } } });
    if (deleted.count === 0) throw AppError.notFound("Cart item");
    return buildCartDto(userId, accountType);
  },

  async clear(userId: string) {
    const cart = await prisma.cart.findUnique({ where: { userId } });
    if (cart) await prisma.cartItem.deleteMany({ where: { cartId: cart.id } });
    return { success: true };
  },

  async applyCoupon(userId: string, accountType: AccountType, code: string) {
    const cart = await ensureCart(userId, accountType);
    const current = await buildCartDto(userId, accountType);
    await evaluateCoupon({ code, userId, subtotalPaise: current.subtotalPaise, orderType: orderTypeFor(accountType) });
    await prisma.cart.update({ where: { id: cart.id }, data: { couponCode: code.trim().toUpperCase() } });
    return buildCartDto(userId, accountType);
  },

  async removeCoupon(userId: string, accountType: AccountType) {
    const cart = await ensureCart(userId, accountType);
    await prisma.cart.update({ where: { id: cart.id }, data: { couponCode: null } });
    return buildCartDto(userId, accountType);
  },

  buildCartDto,
  orderTypeFor,
};
