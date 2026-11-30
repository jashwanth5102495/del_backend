import { prisma } from "../../config/prisma";
import { AppError } from "../../common/errors";
import { notifyUser } from "../notifications/notification.service";
import { recordAudit } from "../../middleware/audit";

export const payoutService = {
  async list(params: { page: number; pageSize: number; status?: string }) {
    const where = params.status ? { status: params.status as never } : {};
    const [items, total] = await Promise.all([
      prisma.payout.findMany({
        where,
        include: {
          partner: { include: { user: { select: { fullName: true, phone: true } }, bankAccount: true } },
          processedBy: { select: { fullName: true } },
        },
        orderBy: { requestedAt: "desc" },
        skip: (params.page - 1) * params.pageSize,
        take: params.pageSize,
      }),
      prisma.payout.count({ where }),
    ]);
    return { items, total };
  },

  async summary() {
    const [pending, paid, requested] = await Promise.all([
      prisma.payout.aggregate({ where: { status: { in: ["REQUESTED", "APPROVED", "PROCESSING"] } }, _sum: { amountPaise: true }, _count: true }),
      prisma.payout.aggregate({ where: { status: "PAID" }, _sum: { amountPaise: true }, _count: true }),
      prisma.payout.count({ where: { status: "REQUESTED" } }),
    ]);
    return {
      pendingPaise: pending._sum.amountPaise ?? 0,
      pendingCount: pending._count,
      paidPaise: paid._sum.amountPaise ?? 0,
      paidCount: paid._count,
      awaitingApproval: requested,
    };
  },

  async decide(payoutId: string, action: "APPROVE" | "REJECT" | "MARK_PAID", actorId: string, reference?: string, note?: string) {
    const payout = await prisma.payout.findUnique({ where: { id: payoutId }, include: { partner: true } });
    if (!payout) throw AppError.notFound("Payout");

    if (action === "APPROVE") {
      if (payout.status !== "REQUESTED") throw AppError.unprocessable("Only requested payouts can be approved");
      const updated = await prisma.payout.update({ where: { id: payoutId }, data: { status: "APPROVED", note: note ?? payout.note } });
      await notifyUser({ userId: payout.partner.userId, title: "Payout approved", body: `Your payout of ₹${(payout.amountPaise / 100).toFixed(2)} was approved and is being processed.`, type: "PAYOUT", push: true });
      await recordAudit({ action: "payout.approved", entityType: "Payout", entityId: payoutId, userId: actorId });
      return updated;
    }

    if (action === "REJECT") {
      if (!["REQUESTED", "APPROVED", "PROCESSING"].includes(payout.status)) throw AppError.unprocessable("This payout can no longer be rejected");
      const updated = await prisma.$transaction(async (tx) => {
        const wallet = await tx.partnerWallet.update({
          where: { partnerId: payout.partnerId },
          data: { pendingPaise: { decrement: payout.amountPaise }, balancePaise: { increment: payout.amountPaise } },
        });
        await tx.partnerWalletTransaction.create({
          data: {
            walletId: wallet.id,
            type: "RELEASE",
            amountPaise: payout.amountPaise,
            balanceAfterPaise: wallet.balancePaise,
            referenceType: "PAYOUT",
            referenceId: payout.id,
            description: note ?? "Payout rejected - amount returned to wallet",
            actorUserId: actorId,
          },
        });
        return tx.payout.update({ where: { id: payoutId }, data: { status: "REJECTED", processedByUserId: actorId, processedAt: new Date(), note: note ?? null } });
      });
      await notifyUser({ userId: payout.partner.userId, title: "Payout rejected", body: note ?? "Your payout request was rejected. The amount is back in your wallet.", type: "PAYOUT", push: true });
      await recordAudit({ action: "payout.rejected", entityType: "Payout", entityId: payoutId, after: { note }, userId: actorId });
      return updated;
    }

    if (!["APPROVED", "PROCESSING", "REQUESTED"].includes(payout.status)) throw AppError.unprocessable("This payout is already settled");
    const updated = await prisma.$transaction(async (tx) => {
      const wallet = await tx.partnerWallet.update({
        where: { partnerId: payout.partnerId },
        data: { pendingPaise: { decrement: payout.amountPaise }, lifetimePaidPaise: { increment: payout.amountPaise } },
      });
      await tx.partnerWalletTransaction.create({
        data: {
          walletId: wallet.id,
          type: "DEBIT",
          amountPaise: payout.amountPaise,
          balanceAfterPaise: wallet.balancePaise,
          referenceType: "PAYOUT",
          referenceId: payout.id,
          description: `Payout settled${reference ? ` (${reference})` : ""}`,
          actorUserId: actorId,
        },
      });
      return tx.payout.update({
        where: { id: payoutId },
        data: { status: "PAID", processedAt: new Date(), processedByUserId: actorId, reference: reference ?? null, note: note ?? payout.note },
      });
    });
    await notifyUser({ userId: payout.partner.userId, title: "Payout sent", body: `₹${(payout.amountPaise / 100).toFixed(2)} has been transferred to your bank account.`, type: "PAYOUT", push: true });
    await recordAudit({ action: "payout.paid", entityType: "Payout", entityId: payoutId, after: { reference }, userId: actorId });
    return updated;
  },
};
