import { prisma } from "../config/prisma";
import { cache } from "../config/redis";
import { logger } from "../config/logger";
import { dispatchService } from "../modules/dispatch/dispatch.service";

const timers: NodeJS.Timeout[] = [];

function register(name: string, fn: () => Promise<unknown>, intervalMs: number, runImmediately = false): void {
  const wrapped = async () => {
    try {
      await fn();
    } catch (error) {
      logger.warn({ err: error, job: name }, "background job failed");
    }
  };
  if (runImmediately) void wrapped();
  const timer = setInterval(wrapped, intervalMs);
  timer.unref();
  timers.push(timer);
}

/**
 * Background jobs run inside the API process: offer expiry drives the dispatch
 * loop, and housekeeping removes expired tokens and idempotency keys.
 * For multi-instance deployments each job is idempotent and safe to run often.
 */
export function startJobs(): void {
  register("dispatch.offer_expiry", () => dispatchService.expireOffers(), 15_000, false);

  register(
    "housekeeping.tokens",
    async () => {
      const now = new Date();
      const [refresh, reset, idem] = await Promise.all([
        prisma.refreshToken.deleteMany({ where: { expiresAt: { lt: new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000) } } }),
        prisma.passwordResetToken.deleteMany({ where: { expiresAt: { lt: now } } }),
        prisma.idempotencyKey.deleteMany({ where: { expiresAt: { lt: now } } }),
      ]);
      await cache.del(`housekeeping:last`);
      await cache.set(`housekeeping:last`, now.toISOString(), 90_000);
      logger.debug({ refresh: refresh.count, reset: reset.count, idem: idem.count }, "housekeeping complete");
    },
    6 * 60 * 60 * 1000,
  );

  register(
    "recurring_orders.due",
    async () => {
      const due = await prisma.recurringOrder.findMany({ where: { isActive: true, nextRunAt: { lte: new Date() } }, take: 50 });
      if (due.length > 0) {
        // Recurring orders require stock and pricing resolution at run time.
        // They are surfaced here so operations can confirm; automatic creation is
        // intentionally not enabled without an approved credit/payment mandate.
        logger.info({ due: due.length }, "recurring orders due for confirmation");
      }
    },
    60 * 60 * 1000,
  );

  logger.info("background jobs started");
}

export function stopJobs(): void {
  for (const timer of timers) clearInterval(timer);
  timers.length = 0;
}
