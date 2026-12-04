/**
 * Fixed-window, per-key request limiter held in memory. On Vercel each warm
 * function instance keeps its own counters, so this caps bursts from one
 * client rather than enforcing a global quota. Together with the response
 * caches and CDN headers it keeps a single visitor from draining the
 * CoinGecko allowance.
 */
export class RateLimiter {
  private hits = new Map<string, { windowStart: number; count: number }>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly maxKeys = 2000,
  ) {}

  /** Returns `ok` and, when refused, how many seconds until the window resets. */
  check(key: string, now: number): { ok: boolean; retryAfter: number; remaining: number } {
    const entry = this.hits.get(key);
    if (!entry || now - entry.windowStart >= this.windowMs) {
      this.hits.delete(key);
      this.hits.set(key, { windowStart: now, count: 1 });
      this.prune(now);
      return { ok: true, retryAfter: 0, remaining: this.limit - 1 };
    }
    if (entry.count >= this.limit) {
      return { ok: false, retryAfter: Math.max(1, Math.ceil((entry.windowStart + this.windowMs - now) / 1000)), remaining: 0 };
    }
    entry.count += 1;
    return { ok: true, retryAfter: 0, remaining: this.limit - entry.count };
  }

  private prune(now: number): void {
    if (this.hits.size <= this.maxKeys) return;
    for (const [key, entry] of this.hits) {
      if (now - entry.windowStart >= this.windowMs || this.hits.size > this.maxKeys) this.hits.delete(key);
      if (this.hits.size <= this.maxKeys) break;
    }
  }
}

/** Best-effort client key from proxy headers. */
export function clientKey(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for") ?? "";
  const first = forwarded.split(",")[0]?.trim();
  return first || request.headers.get("x-real-ip") || "anonymous";
}
