import { prisma } from "../../config/prisma";
import { AppError } from "../../common/errors";
import type { AddressDto } from "@flp/shared-types";
import type { AddressInput } from "@flp/shared-validation";

export function toAddressDto(row: {
  id: string;
  label: string;
  contactName: string;
  contactPhone: string;
  line1: string;
  line2: string | null;
  landmark: string | null;
  city: string;
  state: string;
  pincode: string;
  country: string;
  latitude: number | null;
  longitude: number | null;
  isDefault: boolean;
}): AddressDto {
  return {
    id: row.id,
    label: row.label,
    contactName: row.contactName,
    contactPhone: row.contactPhone,
    line1: row.line1,
    line2: row.line2,
    landmark: row.landmark,
    city: row.city,
    state: row.state,
    pincode: row.pincode,
    country: row.country,
    latitude: row.latitude,
    longitude: row.longitude,
    isDefault: row.isDefault,
  };
}

export const addressService = {
  async list(userId: string) {
    const rows = await prisma.address.findMany({ where: { userId, deletedAt: null }, orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }] });
    return rows.map(toAddressDto);
  },

  async create(userId: string, input: AddressInput) {
    return prisma.$transaction(async (tx) => {
      const count = await tx.address.count({ where: { userId, deletedAt: null } });
      const isDefault = input.isDefault || count === 0;
      if (isDefault) await tx.address.updateMany({ where: { userId, isDefault: true }, data: { isDefault: false } });
      const created = await tx.address.create({
        data: { ...input, userId, isDefault, line2: input.line2 ?? null, landmark: input.landmark ?? null, latitude: input.latitude ?? null, longitude: input.longitude ?? null },
      });
      return toAddressDto(created);
    });
  },

  async update(userId: string, addressId: string, input: Partial<AddressInput>) {
    const existing = await prisma.address.findFirst({ where: { id: addressId, userId, deletedAt: null } });
    if (!existing) throw AppError.notFound("Address");
    return prisma.$transaction(async (tx) => {
      if (input.isDefault) {
        await tx.address.updateMany({ where: { userId, isDefault: true }, data: { isDefault: false } });
      }
      const updated = await tx.address.update({ where: { id: addressId }, data: input });
      return toAddressDto(updated);
    });
  },

  async remove(userId: string, addressId: string) {
    const existing = await prisma.address.findFirst({ where: { id: addressId, userId, deletedAt: null } });
    if (!existing) throw AppError.notFound("Address");
    await prisma.address.update({ where: { id: addressId }, data: { deletedAt: new Date(), isDefault: false } });
    return { success: true };
  },

  toDto: toAddressDto,

  async requireOwned(userId: string, addressId: string) {
    const address = await prisma.address.findFirst({ where: { id: addressId, userId, deletedAt: null } });
    if (!address) throw AppError.notFound("Delivery address");
    return address;
  },
};
