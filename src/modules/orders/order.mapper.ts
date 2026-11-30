import type { Prisma } from "@prisma/client";
import type { AddressDto, OrderDto, OrderItemDto, ShipmentDto } from "@flp/shared-types";
import { addressFromSnapshot } from "./order.utils";

export const orderInclude = {
  items: true,
  customer: { select: { fullName: true } },
  business: { select: { legalName: true } },
  shipments: {
    orderBy: { createdAt: "asc" },
    include: {
      warehouse: { select: { id: true, name: true } },
      booking: {
        select: {
          id: true,
          assignments: {
            where: { status: "ACCEPTED" },
            take: 1,
            select: {
              partner: { select: { id: true, user: { select: { fullName: true } } } },
              vehicle: { select: { registrationNumber: true } },
            },
          },
        },
      },
    },
  },
  statusHistory: { orderBy: { createdAt: "asc" } },
} satisfies Prisma.OrderInclude;

export type OrderRecord = Prisma.OrderGetPayload<{ include: typeof orderInclude }>;

export function toOrderItemDto(item: {
  id: string;
  productId: string;
  productName: string;
  sku: string;
  quantity: number;
  unit: string;
  unitPricePaise: number;
  taxPercent: number;
  taxPaise: number;
  lineTotalPaise: number;
}): OrderItemDto {
  return {
    id: item.id,
    productId: item.productId,
    productName: item.productName,
    sku: item.sku,
    quantity: item.quantity,
    unit: item.unit,
    unitPricePaise: item.unitPricePaise,
    taxPercent: item.taxPercent,
    taxPaise: item.taxPaise,
    lineTotalPaise: item.lineTotalPaise,
  };
}

export function toShipmentDto(shipment: OrderRecord["shipments"][number]): ShipmentDto {
  return {
    id: shipment.id,
    shipmentNumber: shipment.shipmentNumber,
    status: shipment.status,
    warehouseId: shipment.warehouse?.id ?? null,
    warehouseName: shipment.warehouse?.name ?? null,
    partnerId: shipment.booking?.assignments[0]?.partner.id ?? null,
    partnerName: shipment.booking?.assignments[0]?.partner.user.fullName ?? null,
    vehicleNumber: shipment.booking?.assignments[0]?.vehicle?.registrationNumber ?? null,
    bookingId: shipment.booking?.id ?? null,
    tracking: null,
  };
}

export function toOrderDto(order: OrderRecord, timeline: OrderDto["timeline"] = []): OrderDto {
  return {
    id: order.id,
    orderNumber: order.orderNumber,
    orderType: order.orderType,
    status: order.status,
    paymentStatus: order.paymentStatus,
    paymentMethod: order.paymentMethod,
    customerId: order.customerId,
    customerName: order.customer?.fullName,
    businessName: order.business?.legalName ?? null,
    subtotalPaise: order.subtotalPaise,
    discountPaise: order.discountPaise,
    taxPaise: order.taxPaise,
    deliveryFeePaise: order.deliveryFeePaise,
    totalPaise: order.totalPaise,
    currency: order.currency,
    placedAt: order.placedAt.toISOString(),
    scheduledFor: order.scheduledFor?.toISOString() ?? null,
    items: order.items.map(toOrderItemDto),
    shippingAddress: addressFromSnapshot(order.addressSnapshot) as AddressDto | null,
    shipment: order.shipments[0] ? toShipmentDto(order.shipments[0]) : null,
    timeline,
  };
}
