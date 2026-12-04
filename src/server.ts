import http from "node:http";
import { createApp } from "./app";
import { env } from "./config/env";
import { logger } from "./config/logger";
import { prisma } from "./config/prisma";
import { redis } from "./config/redis";
import { initSockets } from "./sockets";
import { startJobs, stopJobs } from "./jobs";
import { trackingService } from "./modules/tracking/tracking.service";
import { ensureBucketExists } from "./integrations/storage";
import { initWhatsApp } from "./integrations/whatsapp";

async function main() {
  const app = createApp();
  const server = http.createServer(app);
  initSockets(server);
  startJobs();
  trackingService.logStartup();

  // Start WhatsApp session (non-blocking – QR ready when super-admin scans)
  void initWhatsApp();

  try {
    await prisma.$queryRaw`SELECT 1`;
    logger.info("database connection verified");
  } catch (error) {
    logger.error({ err: error }, "database is unreachable - run `pnpm db:migrate` before starting the API");
  }

  // Create the MinIO/S3 bucket if it doesn't exist yet (safe no-op on AWS)
  await ensureBucketExists().catch((err) =>
    logger.warn({ err }, "object storage bucket check skipped"),
  );

  server.listen(env.API_PORT, "0.0.0.0", () => {
    logger.info({ port: env.API_PORT, env: env.NODE_ENV }, "API listening");
  });

  const shutdown = async (signal: string) => {
    logger.info({ signal }, "shutting down");
    stopJobs();
    server.close(async () => {
      await prisma.$disconnect().catch(() => undefined);
      if (redis) await redis.quit().catch(() => undefined);
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 15_000).unref();
  };

  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("unhandledRejection", (reason) => logger.error({ err: reason }, "unhandled promise rejection"));
  process.on("uncaughtException", (error) => {
    logger.fatal({ err: error }, "uncaught exception");
    void shutdown("uncaughtException");
  });
}

void main();
