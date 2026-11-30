import Redis from "ioredis";
import { env, featureFlags } from "./env";
import { logger } from "./logger";

/**
 * Cache abstraction. In development without Redis the platform falls back to a
 * bounded in-process store. That is acceptable for OTP and the live-location
 * cache on a single node, but production requires REDIS_URL (validated in env).
 */
export interface CacheStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds?: number): Promise<void>;
  del(key: string): Promise<void>;
  increment(key: string, ttlSeconds?: number): Promise<number>;
  keys(prefix: string): Promise<string[]>;
  readonly kind: "redis" | "memory";
}

class MemoryCacheStore implements CacheStore {
  readonly kind = "memory" as const;
  private readonly store = new Map<string, { value: string; expiresAt: number }>();
  private readonly maxEntries = 10_000;

  private sweep(): void {
    if (this.store.size <= this.maxEntries) return;
    const now = Date.now();
    for (const [key, entry] of this.store) {
      if (entry.expiresAt !== 0 && entry.expiresAt < now) this.store.delete(key);
    }
    while (this.store.size > this.maxEntries) {
      const oldest = this.store.keys().next().value;
      if (oldest === undefined) break;
      this.store.delete(oldest);
    }
  }

  async get(key: string): Promise<string | null> {
    const entry = this.store.get(key);
    if (!entry) return null;
    if (entry.expiresAt !== 0 && entry.expiresAt < Date.now()) {
      this.store.delete(key);
      return null;
    }
    return entry.value;
  }

  async set(key: string, value: string, ttlSeconds = 0): Promise<void> {
    this.store.set(key, { value, expiresAt: ttlSeconds ? Date.now() + ttlSeconds * 1000 : 0 });
    this.sweep();
  }

  async del(key: string): Promise<void> {
    this.store.delete(key);
  }

  async increment(key: string, ttlSeconds = 0): Promise<number> {
    const current = Number((await this.get(key)) ?? "0") + 1;
    const existing = this.store.get(key);
    const expiresAt = existing && existing.expiresAt !== 0 ? existing.expiresAt : ttlSeconds ? Date.now() + ttlSeconds * 1000 : 0;
    this.store.set(key, { value: String(current), expiresAt });
    return current;
  }

  async keys(prefix: string): Promise<string[]> {
    return [...this.store.keys()].filter((k) => k.startsWith(prefix));
  }
}

class RedisCacheStore implements CacheStore {
  readonly kind = "redis" as const;
  constructor(private readonly client: Redis) {}

  get(key: string) {
    return this.client.get(key);
  }

  async set(key: string, value: string, ttlSeconds?: number) {
    if (ttlSeconds) await this.client.set(key, value, "EX", ttlSeconds);
    else await this.client.set(key, value);
  }

  async del(key: string) {
    await this.client.del(key);
  }

  async increment(key: string, ttlSeconds?: number) {
    const value = await this.client.incr(key);
    if (value === 1 && ttlSeconds) await this.client.expire(key, ttlSeconds);
    return value;
  }

  async keys(prefix: string) {
    return this.client.keys(`${prefix}*`);
  }
}

export let redis: Redis | null = null;

if (featureFlags.redis && env.REDIS_URL) {
  redis = new Redis(env.REDIS_URL, {
    maxRetriesPerRequest: 2,
    enableReadyCheck: true,
    lazyConnect: true,
    retryStrategy: (times) => Math.min(times * 200, 5000),
  });
  redis.on("error", (error) => logger.warn({ err: error.message }, "Redis connection error"));
  redis.on("ready", () => logger.info("Redis connected"));
  redis.connect().catch((error: Error) => logger.warn({ err: error.message }, "Redis unavailable; using in-process cache"));
}

export const cache: CacheStore = redis ? new RedisCacheStore(redis) : new MemoryCacheStore();

if (!redis) {
  logger.warn("REDIS_URL not set - using in-process cache (single-node development only)");
}

/** Live driver positions are cached here for sub-second reads during tracking. */
export const LOCATION_CACHE_PREFIX = "loc:";
export const LOCATION_CACHE_TTL_SECONDS = 300;

export async function getCachedLocation(
  partnerId: string,
): Promise<{ latitude: number; longitude: number; recordedAt: string; heading?: number | null; speedKph?: number | null } | null> {
  const raw = await cache.get(`${LOCATION_CACHE_PREFIX}${partnerId}`);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as { latitude: number; longitude: number; recordedAt: string };
  } catch {
    return null;
  }
}

export async function setCachedLocation(
  partnerId: string,
  location: { latitude: number; longitude: number; recordedAt: string; heading?: number | null; speedKph?: number | null },
): Promise<void> {
  await cache.set(`${LOCATION_CACHE_PREFIX}${partnerId}`, JSON.stringify(location), LOCATION_CACHE_TTL_SECONDS);
}
