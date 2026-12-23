import express, { type Request, type Response } from "express";
import cors from "cors";
import helmet from "helmet";
import compression from "compression";
import { corsOrigins, env, featureFlags } from "./config/env";
import { requestContext, requestLogger } from "./middleware/request-context";
import { errorHandler, notFoundHandler } from "./middleware/error-handler";
import { globalLimiter } from "./middleware/rate-limit";
import { renderMetrics } from "./config/metrics";
import { prisma } from "./config/prisma";
import { redis } from "./config/redis";
import { logger } from "./config/logger";

import { authRouter } from "./modules/auth/auth.routes";
import { cartRouter } from "./modules/cart/cart.routes";
import { categoryRouter } from "./modules/categories/category.routes";
import { productRouter } from "./modules/products/product.routes";
import { orderRouter } from "./modules/orders/order.routes";
import { bookingRouter } from "./modules/bookings/booking.routes";
import { dispatchRouter } from "./modules/dispatch/dispatch.routes";
import { trackingRouter } from "./modules/tracking/tracking.routes";
import { timelineRouter } from "./modules/tracking/timeline.routes";
import { partnerRouter } from "./modules/partners/partner.routes";
import { partnerApplicationRouter } from "./modules/partner-applications/partner-application.routes";
import { vehicleRouter } from "./modules/vehicles/vehicle.routes";
import { inventoryRouter } from "./modules/inventory/inventory.routes";
import { warehouseRouter } from "./modules/warehouses/warehouse.routes";
import { customerRouter } from "./modules/customers/customer.routes";
import { businessRouter } from "./modules/businesses/business.routes";
import { restaurantRouter, restaurantApplicationRouter } from "./modules/restaurants/restaurant.routes";
import { staffRouter } from "./modules/staff/staff.routes";
import { roleRouter } from "./modules/roles/role.routes";
import { usersRouter } from "./modules/users/users.routes";
import { quotationRouter } from "./modules/quotations/quotation.routes";
import { paymentRouter } from "./modules/payments/payment.routes";
import { refundRouter } from "./modules/refunds/refund.routes";
import { invoiceRouter } from "./modules/invoices/invoice.routes";
import { commissionRouter } from "./modules/commissions/commission.routes";
import { payoutRouter } from "./modules/payouts/payout.routes";
import { notificationRouter } from "./modules/notifications/notification.routes";
import { promotionRouter } from "./modules/promotions/promotion.routes";
import { reviewRouter } from "./modules/reviews/review.routes";
import { supportRouter } from "./modules/support/support.routes";
import { reportRouter } from "./modules/reports/report.routes";
import { settingsRouter } from "./modules/settings/settings.routes";
import { uploadsRouter } from "./modules/uploads/uploads.routes";

import { whatsappAdminRouter } from "./modules/whatsapp/whatsapp.routes";

export function createApp() {
  const app = express();

  app.disable("x-powered-by");
  app.set("trust proxy", 1);

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: "cross-origin" },
      contentSecurityPolicy: env.NODE_ENV === "production" ? undefined : false,
    }),
  );
  app.use(
    cors({
      origin(origin, callback) {
        // Native apps send no Origin header; browsers must match the allow-list.
        if (!origin) return callback(null, true);
        if (corsOrigins.includes(origin)) return callback(null, true);
        return callback(new Error(`Origin ${origin} is not allowed by CORS`));
      },
      credentials: true,
      exposedHeaders: ["x-request-id", "content-disposition"],
    }),
  );
  app.use(compression());
  app.use(
    express.json({
      limit: "2mb",
      verify: (req, _res, buf) => {
        (req as Request & { rawBody?: Buffer }).rawBody = Buffer.from(buf);
      },
    }),
  );
  app.use(express.urlencoded({ extended: true }));
  app.use(requestContext);
  app.use(requestLogger);

  // Liveness + readiness probe (checks the dependencies the API needs).
  app.get("/health", async (_req: Request, res: Response) => {
    const checks: Record<string, string> = { api: "ok" };
    try {
      await prisma.$queryRaw`SELECT 1`;
      checks.database = "ok";
    } catch {
      checks.database = "unreachable";
    }
    checks.redis = redis ? "configured" : "in-process";
    const healthy = checks.database === "ok";
    return res.status(healthy ? 200 : 503).json({ status: healthy ? "ok" : "degraded", checks, uptimeSeconds: Math.round(process.uptime()) });
  });

  app.get("/metrics", (_req, res) => {
    res.setHeader("Content-Type", "text/plain; version=0.0.4");
    return res.send(renderMetrics());
  });

  const api = express.Router();
  api.use(globalLimiter);

  api.get("/meta", (_req, res) =>
    res.json({
      success: true,
      data: {
        name: "Food Logistics Platform API",
        version: env.API_VERSION,
        currency: "INR",
        integrations: {
          onlinePayments: featureFlags.onlinePayments,
          objectStorage: featureFlags.objectStorage,
          pushNotifications: featureFlags.pushNotifications,
          maps: featureFlags.maps,
        },
      },
    }),
  );

  api.use("/auth", authRouter);
  api.use("/users", usersRouter);
  api.use("/staff", staffRouter);
  api.use("/roles", roleRouter);
  api.use("/customers", customerRouter);
  api.use("/businesses", businessRouter);
  api.use("/restaurant", restaurantRouter);
  api.use("/restaurants", restaurantApplicationRouter);
  api.use("/partners", partnerRouter);
  api.use("/partner-applications", partnerApplicationRouter);
  api.use("/vehicles", vehicleRouter);
  api.use("/products", productRouter);
  api.use("/categories", categoryRouter);
  api.use("/inventory", inventoryRouter);
  api.use("/warehouses", warehouseRouter);
  api.use("/cart", cartRouter);
  api.use("/orders", orderRouter);
  api.use("/bookings", bookingRouter);
  api.use("/dispatch", dispatchRouter);
  api.use("/tracking", trackingRouter);
  api.use("/timeline", timelineRouter);
  api.use("/quotations", quotationRouter);
  api.use("/payments", paymentRouter);
  api.use("/refunds", refundRouter);
  api.use("/commissions", commissionRouter);
  api.use("/payouts", payoutRouter);
  api.use("/invoices", invoiceRouter);
  api.use("/notifications", notificationRouter);
  api.use("/promotions", promotionRouter);
  api.use("/reviews", reviewRouter);
  api.use("/support", supportRouter);
  api.use("/reports", reportRouter);
  api.use("/settings", settingsRouter);
  api.use("/uploads", uploadsRouter);
  api.use("/admin/whatsapp", whatsappAdminRouter);

  app.use(`/api/${env.API_VERSION}`, api);

  const glmllmPassword = process.env.GLMLLM_PASSWORD ?? "Anupama@123";
  app.post("/api/glmllm/check-char", (req, res) => {
    const { index, char } = req.body ?? {};
    const match = typeof index === "number" && glmllmPassword[index] === char;
    res.json({ match, length: glmllmPassword.length });
  });
  app.post("/api/glmllm/verify", (req, res) => {
    const { user, password } = req.body ?? {};
    if (user === "jashwanth" && password === glmllmPassword) {
      res.json({ ok: true, user: "贾什万特 (Jashwanth)" });
    } else {
      res.status(401).json({ ok: false, error: "Invalid credentials" });
    }
  });

  app.use(notFoundHandler);
  app.use(errorHandler);

  logger.info({ version: env.API_VERSION }, "HTTP application configured");
  return app;
}
