import { randomBytes, randomInt } from "node:crypto";

const ALPHABET = "0123456789ABCDEFGHJKLMNPQRSTUVWXYZ";

function randomSegment(length: number): string {
  let out = "";
  for (let i = 0; i < length; i += 1) out += ALPHABET[randomInt(0, ALPHABET.length)];
  return out;
}

function dateStamp(date = new Date()): string {
  const yy = String(date.getFullYear()).slice(2);
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  return `${yy}${mm}${dd}`;
}

/** Human-readable, sortable, collision-resistant business identifiers. */
export function businessRef(prefix: string): string {
  return `${prefix}-${dateStamp()}-${randomSegment(6)}`;
}

export const orderNumber = () => businessRef("ORD");
export const bookingNumber = () => businessRef("BKG");
export const shipmentNumber = () => businessRef("SHP");
export const quotationNumber = () => businessRef("QTN");
export const paymentNumber = () => businessRef("PAY");
export const refundNumber = () => businessRef("RFD");
export const invoiceNumber = () => businessRef("INV");
export const payoutNumber = () => businessRef("POT");
export const ticketNumber = () => businessRef("TKT");

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("hex");
}
