import { Router } from "express";
import { z } from "zod";
import { asyncHandler } from "../../common/async-handler";
import { authenticate } from "../../middleware/auth";
import { requirePermission } from "../../middleware/permissions";
import { ok } from "../../common/api-response";
import { reportService } from "./report.service";

function range(query: Record<string, unknown>) {
  const to = typeof query.to === "string" ? new Date(query.to) : new Date();
  const from = typeof query.from === "string" ? new Date(query.from) : new Date(to.getFullYear(), to.getMonth() - 1, to.getDate());
  return { from, to };
}

export const reportRouter = Router();
reportRouter.use(authenticate);

reportRouter.get("/dashboard", requirePermission("dashboard:read"), asyncHandler(async (_req, res) => ok(res, await reportService.dashboard())));
reportRouter.get("/orders", requirePermission("reports:read"), asyncHandler(async (req, res) => {
  const { from, to } = range(req.query);
  return ok(res, await reportService.ordersReport(from, to));
}));
reportRouter.get("/revenue", requirePermission("reports:read"), asyncHandler(async (req, res) => {
  const { from, to } = range(req.query);
  return ok(res, await reportService.revenueReport(from, to));
}));
reportRouter.get("/logistics", requirePermission("reports:read"), asyncHandler(async (req, res) => {
  const { from, to } = range(req.query);
  return ok(res, await reportService.logisticsReport(from, to));
}));
reportRouter.get("/partners", requirePermission("reports:read"), asyncHandler(async (req, res) => {
  const { from, to } = range(req.query);
  return ok(res, await reportService.partnerReport(from, to));
}));
reportRouter.get("/inventory", requirePermission("reports:read"), asyncHandler(async (_req, res) => ok(res, await reportService.inventoryReport())));
reportRouter.get(
  "/export/:resource",
  requirePermission("reports:read"),
  asyncHandler(async (req, res) => {
    const resource = z.enum(["orders", "bookings", "payments", "partners"]).parse(req.params.resource);
    const { from, to } = range(req.query);
    const { filename, csv } = await reportService.exportCsv(resource, from, to);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    return res.send(csv);
  }),
);
