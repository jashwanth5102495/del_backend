import { prisma } from "../../config/prisma";
import { env } from "../../config/env";
import { AppError } from "../../common/errors";
import { recordAudit } from "../../middleware/audit";

export interface PlatformConfig {
  commissionPercent: number;
  defaultGstPercent: number;
  logisticsGstPercent: number;
  platformFeePaise: number;
  currency: string;
  dispatchOfferTtlSeconds: number;
  locationStaleSeconds: number;
  supportEmail: string;
  freeDeliveryThresholdPaise: number;
}

const DEFAULTS: PlatformConfig = {
  commissionPercent: env.PLATFORM_COMMISSION_PERCENT,
  defaultGstPercent: env.DEFAULT_GST_PERCENT,
  logisticsGstPercent: env.LOGISTICS_GST_PERCENT,
  platformFeePaise: env.DEFAULT_PLATFORM_FEE_PAISE,
  currency: "INR",
  dispatchOfferTtlSeconds: env.DISPATCH_OFFER_TTL_SECONDS,
  locationStaleSeconds: env.LOCATION_STALE_SECONDS,
  supportEmail: "support@foodlogistics.example",
  freeDeliveryThresholdPaise: 0,
};

const CONFIG_KEY = "platform.config";
let cached: { value: PlatformConfig; at: number } | null = null;
const CACHE_MS = 30_000;

export function invalidateConfigCache(): void {
  cached = null;
}

export const settingsService = {
  async getConfig(): Promise<PlatformConfig> {
    if (cached && Date.now() - cached.at < CACHE_MS) return cached.value;
    const row = await prisma.setting.findUnique({ where: { key: CONFIG_KEY } });
    const value = { ...DEFAULTS, ...((row?.value as Partial<PlatformConfig> | null) ?? {}) };
    cached = { value, at: Date.now() };
    return value;
  },

  async updateConfig(patch: Partial<PlatformConfig>, userId: string) {
    const current = await this.getConfig();
    const next = { ...current, ...patch };
    if (next.commissionPercent < 0 || next.commissionPercent > 50) throw AppError.validation("Commission must be between 0 and 50%");
    if (next.defaultGstPercent < 0 || next.defaultGstPercent > 28) throw AppError.validation("GST must be between 0 and 28%");
    if (next.logisticsGstPercent < 0 || next.logisticsGstPercent > 28) throw AppError.validation("Logistics GST must be between 0 and 28%");

    await prisma.setting.upsert({
      where: { key: CONFIG_KEY },
      create: { key: CONFIG_KEY, value: next as never, updatedByUserId: userId, description: "Platform-wide commerce configuration" },
      update: { value: next as never, updatedByUserId: userId },
    });
    await recordAudit({ action: "settings.update", entityType: "Setting", entityId: CONFIG_KEY, before: current, after: next, userId });
    invalidateConfigCache();
    return next;
  },

  async list() {
    return prisma.setting.findMany({ orderBy: { key: "asc" } });
  },

  async upsert(key: string, value: unknown, userId: string) {
    const row = await prisma.setting.upsert({
      where: { key },
      create: { key, value: value as never, updatedByUserId: userId },
      update: { value: value as never, updatedByUserId: userId },
    });
    invalidateConfigCache();
    await recordAudit({ action: "settings.upsert", entityType: "Setting", entityId: key, after: value, userId });
    return row;
  },
};
