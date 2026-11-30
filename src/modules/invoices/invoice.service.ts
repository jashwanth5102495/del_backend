import { prisma } from "../../config/prisma";
import { AppError } from "../../common/errors";
import { invoiceNumber } from "../../common/ids";
import { computeGst } from "../../utils/gst";
import { settingsService } from "../settings/settings.service";
import PDFDocument from "pdfkit";
import type { InvoiceDto } from "@flp/shared-types";
import type { Prisma } from "@prisma/client";

function toDto(row: {
  id: string;
  invoiceNumber: string;
  type: string;
  status: string;
  orderId: string | null;
  bookingId: string | null;
  customerId: string;
  gstin: string | null;
  taxablePaise: number;
  totalPaise: number;
  issuedAt: Date;
  dueAt: Date | null;
  pdfUrl: string | null;
  customer?: { fullName: string } | null;
}): InvoiceDto {
  return {
    id: row.id,
    invoiceNumber: row.invoiceNumber,
    type: row.type as InvoiceDto["type"],
    status: row.status as InvoiceDto["status"],
    orderId: row.orderId,
    bookingId: row.bookingId,
    customerName: row.customer?.fullName ?? "Customer",
    subtotalPaise: row.taxablePaise,
    taxPaise: row.taxablePaise === 0 ? 0 : Math.max(0, row.totalPaise - row.taxablePaise),
    totalPaise: row.totalPaise,
    issuedAt: row.issuedAt.toISOString(),
    dueAt: row.dueAt?.toISOString() ?? null,
    pdfUrl: row.pdfUrl,
    gstin: row.gstin,
  };
}

async function sellerState(): Promise<string> {
  const config = await settingsService.getConfig();
  return (config as unknown as { sellerState?: string }).sellerState ?? "Karnataka";
}

export const invoiceService = {
  async ensureForOrder(orderId: string) {
    const existing = await prisma.invoice.findFirst({ where: { orderId } });
    if (existing) return existing;

    const order = await prisma.order.findUnique({ where: { id: orderId }, include: { items: true, customer: true, business: true } });
    if (!order) throw AppError.notFound("Order");

    const address = (order.addressSnapshot ?? {}) as Record<string, unknown>;
    const placeOfSupply = String(address.state ?? "");
    const seller = await sellerState();
    const interState = placeOfSupply !== "" && placeOfSupply.toLowerCase() !== seller.toLowerCase();
    const gst = computeGst(order.taxPaise, 100, interState);

    const deliveryTaxPaise = Math.max(0, order.taxPaise - order.items.reduce((sum, item) => sum + item.taxPaise, 0));
    const lines: Prisma.InvoiceLineCreateWithoutInvoiceInput[] = [
      ...order.items.map((item) => ({
        description: `${item.productName} (${item.sku})`,
        quantity: item.quantity,
        unit: item.unit,
        unitPricePaise: item.unitPricePaise,
        taxPercent: item.taxPercent,
        taxPaise: item.taxPaise,
        totalPaise: item.lineTotalPaise + item.taxPaise,
      })),
      ...(order.deliveryFeePaise > 0
        ? [
            {
              description: "Delivery charges",
              quantity: 1,
              unit: "service",
              unitPricePaise: order.deliveryFeePaise,
              taxPercent: 18,
              taxPaise: deliveryTaxPaise,
              totalPaise: order.deliveryFeePaise + deliveryTaxPaise,
            },
          ]
        : []),
    ];

    return prisma.invoice.create({
      data: {
        invoiceNumber: invoiceNumber(),
        type: "ORDER",
        status: order.paymentStatus === "CAPTURED" ? "PAID" : "ISSUED",
        orderId: order.id,
        customerId: order.customerId,
        businessId: order.businessId,
        gstin: order.business?.gstin ?? null,
        placeOfSupply,
        taxablePaise: Math.max(0, order.subtotalPaise - order.discountPaise) + order.deliveryFeePaise,
        cgstPaise: gst.cgstPaise,
        sgstPaise: gst.sgstPaise,
        igstPaise: gst.igstPaise,
        totalPaise: order.totalPaise,
        dueAt: order.paymentMethod === "CREDIT_ACCOUNT" ? new Date(Date.now() + 30 * 24 * 60 * 60 * 1000) : null,
        lines: { create: lines },
      },
      include: { lines: true },
    });
  },

  async ensureForBooking(bookingId: string) {
    const existing = await prisma.invoice.findFirst({ where: { bookingId } });
    if (existing) return existing;
    const booking = await prisma.transportBooking.findUnique({
      where: { id: bookingId },
      include: { stops: true, cargo: true, business: true, customer: true },
    });
    if (!booking) throw AppError.notFound("Booking");

    const placeOfSupply = booking.stops.find((s) => s.type === "DROPOFF")?.state ?? "";
    const seller = await sellerState();
    const interState = !!placeOfSupply && placeOfSupply.toLowerCase() !== seller.toLowerCase();
    const gst = computeGst(booking.taxPaise, 100, interState);

    const lines: Prisma.InvoiceLineCreateWithoutInvoiceInput[] = [
      {
        description: `Freight charges ${booking.bookingNumber}`,
        quantity: 1,
        unit: "trip",
        unitPricePaise: booking.baseFarePaise + booking.distanceFarePaise + booking.weightFarePaise,
        taxPercent: 5,
        taxPaise: 0,
        totalPaise: booking.baseFarePaise + booking.distanceFarePaise + booking.weightFarePaise,
      },
      ...(booking.loadingChargePaise > 0
        ? [{ description: "Loading / unloading", quantity: 1, unit: "service", unitPricePaise: booking.loadingChargePaise, taxPercent: 18, taxPaise: 0, totalPaise: booking.loadingChargePaise }]
        : []),
      ...(booking.platformFeePaise > 0
        ? [{ description: "Platform fee", quantity: 1, unit: "service", unitPricePaise: booking.platformFeePaise, taxPercent: 18, taxPaise: 0, totalPaise: booking.platformFeePaise }]
        : []),
      { description: "GST", quantity: 1, unit: "tax", unitPricePaise: booking.taxPaise, taxPercent: 18, taxPaise: booking.taxPaise, totalPaise: booking.taxPaise },
    ];

    return prisma.invoice.create({
      data: {
        invoiceNumber: invoiceNumber(),
        type: "TRANSPORT",
        status: booking.paymentStatus === "CAPTURED" ? "PAID" : "ISSUED",
        bookingId: booking.id,
        customerId: booking.customerId,
        businessId: booking.businessId,
        gstin: booking.business?.gstin ?? null,
        placeOfSupply,
        taxablePaise: booking.totalPaise - booking.taxPaise,
        cgstPaise: gst.cgstPaise,
        sgstPaise: gst.sgstPaise,
        igstPaise: gst.igstPaise,
        totalPaise: booking.totalPaise,
        lines: { create: lines },
      },
      include: { lines: true },
    });
  },

  async list(params: { userId: string; isStaff: boolean; page: number; pageSize: number; type?: string }) {
    const where: Prisma.InvoiceWhereInput = {
      ...(params.isStaff ? {} : { customerId: params.userId }),
      ...(params.type ? { type: params.type as never } : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.invoice.findMany({
        where,
        include: { customer: { select: { fullName: true } }, order: { select: { orderNumber: true } }, booking: { select: { bookingNumber: true } } },
        orderBy: { issuedAt: "desc" },
        skip: (params.page - 1) * params.pageSize,
        take: params.pageSize,
      }),
      prisma.invoice.count({ where }),
    ]);
    return { items: rows.map((row) => ({ ...toDto(row), documentNumber: row.order?.orderNumber ?? row.booking?.bookingNumber ?? null })), total };
  },

  async get(id: string, userId: string, isStaff: boolean) {
    const invoice = await prisma.invoice.findUnique({
      where: { id },
      include: { lines: true, customer: { select: { fullName: true, email: true } }, business: true, order: true, booking: true },
    });
    if (!invoice) throw AppError.notFound("Invoice");
    if (!isStaff && invoice.customerId !== userId) throw AppError.forbidden();
    return invoice;
  },

  async renderPdf(id: string, userId: string, isStaff: boolean): Promise<Buffer> {
    const invoice = await this.get(id, userId, isStaff);
    const config = await settingsService.getConfig();
    return new Promise<Buffer>((resolve, reject) => {
      try {
        const doc = new PDFDocument({ size: "A4", margin: 48 });
        const chunks: Buffer[] = [];
        doc.on("data", (chunk: Buffer) => chunks.push(chunk));
        doc.on("end", () => resolve(Buffer.concat(chunks)));
        doc.on("error", reject);

        doc.fontSize(18).text("Tax Invoice", { align: "right" });
        doc.fontSize(10).fillColor("#555").text(`Invoice ${invoice.invoiceNumber}`, { align: "right" });
        doc.text(`Issued ${new Date(invoice.issuedAt).toLocaleDateString("en-IN")}`, { align: "right" });
        doc.moveDown(1.5);

        doc.fillColor("#111").fontSize(13).text("Food Logistics Platform");
        doc.fontSize(9).fillColor("#555").text(`Place of supply: ${invoice.placeOfSupply ?? "India"}`);
        if (invoice.gstin) doc.text(`Customer GSTIN: ${invoice.gstin}`);
        doc.moveDown(1);
        doc.fillColor("#111").fontSize(11).text("Billed to");
        doc.fontSize(9).fillColor("#555").text(invoice.customer?.fullName ?? "Customer");
        if (invoice.business?.legalName) doc.text(invoice.business.legalName);
        doc.moveDown(1.5);

        const tableTop = doc.y;
        const columns = [48, 260, 330, 400, 470];
        doc.fontSize(9).fillColor("#111");
        ["Description", "Qty", "Rate", "Tax", "Amount"].forEach((label, index) => doc.text(label, columns[index]!, tableTop));
        doc.moveTo(48, tableTop + 14).lineTo(547, tableTop + 14).strokeColor("#ddd").stroke();

        let y = tableTop + 20;
        for (const line of invoice.lines) {
          if (y > 700) {
            doc.addPage();
            y = 60;
          }
          doc.fillColor("#333").text(line.description, columns[0]!, y, { width: 200 });
          doc.text(String(line.quantity), columns[1]!, y);
          doc.text(`₹${(line.unitPricePaise / 100).toFixed(2)}`, columns[2]!, y);
          doc.text(`₹${(line.taxPaise / 100).toFixed(2)}`, columns[3]!, y);
          doc.text(`₹${(line.totalPaise / 100).toFixed(2)}`, columns[4]!, y);
          y += 22;
        }

        doc.moveTo(48, y + 4).lineTo(547, y + 4).strokeColor("#ddd").stroke();
        y += 16;
        const totalsX = 360;
        doc.fillColor("#555").text("Taxable value", totalsX, y);
        doc.text(`₹${(invoice.taxablePaise / 100).toFixed(2)}`, 470, y);
        y += 16;
        if (invoice.cgstPaise > 0) {
          doc.text("CGST", totalsX, y);
          doc.text(`₹${(invoice.cgstPaise / 100).toFixed(2)}`, 470, y);
          y += 16;
          doc.text("SGST", totalsX, y);
          doc.text(`₹${(invoice.sgstPaise / 100).toFixed(2)}`, 470, y);
          y += 16;
        }
        if (invoice.igstPaise > 0) {
          doc.text("IGST", totalsX, y);
          doc.text(`₹${(invoice.igstPaise / 100).toFixed(2)}`, 470, y);
          y += 16;
        }
        doc.fillColor("#111").fontSize(11).text("Total", totalsX, y);
        doc.text(`₹${(invoice.totalPaise / 100).toFixed(2)}`, 470, y);

        doc.fontSize(8).fillColor("#777").text(
          `Computer generated invoice. This is a system document and does not require a signature. Currency ${config.currency}.`,
          48,
          760,
          { width: 499 },
        );
        doc.end();
      } catch (error) {
        reject(error);
      }
    });
  },
};
