import { Router } from "express";
import { asyncHandler } from "../../common/async-handler";
import { authenticate } from "../../middleware/auth";
import { requirePermission } from "../../middleware/permissions";
import { ok, paginated } from "../../common/api-response";
import { buildMeta } from "../../common/pagination";
import { prisma } from "../../config/prisma";

export const commissionRouter = Router();
commissionRouter.use(authenticate, requirePermission("commissions:read"));

commissionRouter.get("/", asyncHandler(async (req, res) => {
  const page = Number(req.query.page ?? 1);
  const pageSize = Math.min(Number(req.query.pageSize ?? 20), 100);
  const where = {
    ...(typeof req.query.partnerId === "string" ? { partnerId: req.query.partnerId } : {}),
    ...(typeof req.query.status === "string" ? { status: req.query.status } : {}),
  };
  const [items, total] = await Promise.all([
    prisma.commission.findMany({
      where,
      include: {
        partner: { include: { user: { select: { fullName: true } } } },
        booking: { select: { bookingNumber: true } },
        order: { select: { orderNumber: true } },
      },
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.commission.count({ where }),
  ]);
  return paginated(res, items, buildMeta(page, pageSize, total));
}));

commissionRouter.get("/summary", asyncHandler(async (_req, res) => {
  const [totals, pending, byPartner] = await Promise.all([
    prisma.commission.aggregate({ _sum: { grossPaise: true, commissionPaise: true, partnerEarningPaise: true }, _count: true }),
    prisma.commission.aggregate({ where: { status: "PENDING" }, _sum: { commissionPaise: true } }),
    prisma.commission.groupBy({
      by: ["partnerId"],
      _sum: { commissionPaise: true, partnerEarningPaise: true },
      orderBy: { _sum: { commissionPaise: "desc" } },
      take: 10,
    }),
  ]);
  const partnerIds = byPartner.map((p) => p.partnerId).filter((id): id is string => !!id);
  const partners = await prisma.partnerProfile.findMany({
    where: { id: { in: partnerIds } },
    include: { user: { select: { fullName: true } } },
  });
  return ok(res, {
    grossPaise: totals._sum.grossPaise ?? 0,
    commissionPaise: totals._sum.commissionPaise ?? 0,
    partnerEarningPaise: totals._sum.partnerEarningPaise ?? 0,
    settledCount: totals._count,
    pendingCommissionPaise: pending._sum.commissionPaise ?? 0,
    topPartners: byPartner.map((row) => ({
      partnerId: row.partnerId,
      name: partners.find((p) => p.id === row.partnerId)?.user.fullName ?? "Unknown",
      commissionPaise: row._sum.commissionPaise ?? 0,
      partnerEarningPaise: row._sum.partnerEarningPaise ?? 0,
    })),
  });
}));
