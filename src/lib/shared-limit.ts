import { createHash } from "node:crypto";

import { RateLimiter } from "./rate-limit";

type Env = Record<string, string | undefined>;

/** REST endpoint and token of an Upstash Redis or Vercel KV store, when the project has one attached. */
export function sharedStoreFromEnv(env: Env = process.env): { url: string; token: string } | null {
  const url = (env.UPSTASH_REDIS_REST_URL ?? env.KV_REST_API_URL ?? "").trim().replace(/\/+$/, "");
  const token = (env.UPSTASH_REDIS_REST_TOKEN ?? env.KV_REST_API_TOKEN ?? "").trim();
  return url && token ? { url, token } : null;
}

/**
 * Rate limiter that counts in a shared Redis (so every Vercel instance sees the same count) when
 * UPSTASH_REDIS_REST_* or KV_REST_API_* variables exist, and otherwise, or on any store error or
 * timeout, falls back to the per-instance in-memory limiter. It fails open: a broken store never
 * blocks a visitor. Client keys are hashed before they leave the process.
 */
export class SharedRateLimiter {
  private readonly local: RateLimiter;

  constructor(
    private readonly name: string,
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly deps: { env?: Env; fetchImpl?: typeof fetch; timeoutMs?: number } = {},
  ) {
    this.local = new RateLimiter(limit, windowMs);
  }

  get shared(): boolean {
    return sharedStoreFromEnv(this.deps.env) !== null;
  }

  async check(key: string, now: number): Promise<{ ok: boolean; retryAfter: number; remaining: number; shared: boolean }> {
    const store = sharedStoreFromEnv(this.deps.env);
    if (store) {
      try {
        const bucket = Math.floor(now / this.windowMs);
        const redisKey = `pool-leader:${this.name}:${createHash("sha256").update(key).digest("hex").slice(0, 24)}:${bucket}`;
        const ttl = Math.ceil((this.windowMs * 2) / 1000);
        const response = await (this.deps.fetchImpl ?? fetch)(`${store.url}/pipeline`, {
          method: "POST",
          headers: { Authorization: `Bearer ${store.token}`, "Content-Type": "application/json" },
          body: JSON.stringify([
            ["INCR", redisKey],
            ["EXPIRE", redisKey, String(ttl)],
          ]),
          signal: AbortSignal.timeout(this.deps.timeoutMs ?? 1500),
          cache: "no-store",
        });
        if (response.ok) {
          const body = (await response.json()) as Array<{ result?: unknown }>;
          const count = Number(body?.[0]?.result);
          if (Number.isFinite(count) && count >= 1) {
            const resetAt = (bucket + 1) * this.windowMs;
            return {
              ok: count <= this.limit,
              retryAfter: count <= this.limit ? 0 : Math.max(1, Math.ceil((resetAt - now) / 1000)),
              remaining: Math.max(0, this.limit - count),
              shared: true,
            };
          }
        }
      } catch {
        // Fail open to the local limiter below.
      }
    }
    return { ...this.local.check(key, now), shared: false };
  }
}
