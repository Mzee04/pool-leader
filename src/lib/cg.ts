import "server-only";

import { SOL_MINT } from "./tokens";
import { TtlCache } from "./ttl-cache";
import type { DataSource, Resolution } from "./types";

const PRO_ORIGIN = "https://pro-api.coingecko.com/api/v3/onchain";
const PUBLIC_ORIGIN = "https://api.geckoterminal.com/api/v2";
const PROBE_POOL = "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE";

export type Candle = {
  ts: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};

export type CgPool = {
  dex: string;
  address: string;
  name: string;
  baseMint: string;
  quoteMint: string;
  liquidityUsd: number;
  volume24hUsd: number;
};

export type TokenMeta = {
  mint: string;
  symbol: string;
  name: string;
};

const QUEUE_BUDGET_MS = 40_000;
const PUBLIC_COOLDOWN_MS = 5 * 60_000;

export class CgHttpError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "CgHttpError";
  }
}

export type CgDeps = {
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  env?: Record<string, string | undefined>;
  now?: () => number;
  publicGapMs?: number;
  proGapMs?: number;
  backoffMs?: number[];
  poolTtlMs?: number;
  ohlcvTtlMs?: number;
};

const PUBLIC_RESOLUTION: Resolution = {
  source: "geckoterminal",
  timeframe: "minute",
  aggregate: 1,
  barSeconds: 60,
  label: "1m (Public Fallback)",
  probed: true,
};

const PRO_RESOLUTION: Resolution = {
  source: "coingecko",
  timeframe: "second",
  aggregate: 1,
  barSeconds: 1,
  label: "1s (CoinGecko Analyst)",
  probed: true,
};

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function stripNetwork(id: string | undefined): string {
  if (!id) return "";
  const split = id.indexOf("_");
  return split >= 0 ? id.slice(split + 1) : id;
}

function asNumber(value: unknown): number {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
  return Number.isFinite(n) ? n : 0;
}

export function parsePools(body: unknown): CgPool[] {
  const data = (body as { data?: unknown })?.data;
  if (!Array.isArray(data)) return [];
  const pools: CgPool[] = [];
  for (const item of data) {
    const row = item as {
      id?: string;
      attributes?: {
        address?: string;
        name?: string;
        reserve_in_usd?: string | number;
        volume_usd?: { h24?: string | number };
      };
      relationships?: {
        base_token?: { data?: { id?: string } };
        quote_token?: { data?: { id?: string } };
        dex?: { data?: { id?: string } };
      };
    };
    const address = row.attributes?.address || stripNetwork(row.id);
    if (!address) continue;
    pools.push({
      dex: row.relationships?.dex?.data?.id || "unknown",
      address,
      name: String(row.attributes?.name ?? ""),
      baseMint: stripNetwork(row.relationships?.base_token?.data?.id),
      quoteMint: stripNetwork(row.relationships?.quote_token?.data?.id),
      liquidityUsd: asNumber(row.attributes?.reserve_in_usd),
      volume24hUsd: asNumber(row.attributes?.volume_usd?.h24),
    });
  }
  return pools;
}

export function parseToken(body: unknown, mint: string): TokenMeta | null {
  const data = (body as { data?: { attributes?: Record<string, unknown> } })?.data;
  const attributes = data?.attributes;
  if (!attributes) return null;
  const symbol = String(attributes.symbol ?? "").trim();
  const name = String(attributes.name ?? "").trim();
  if (!symbol && !name) return null;
  return {
    mint: String(attributes.address ?? mint),
    symbol: symbol || mint.slice(0, 4),
    name: name || symbol || "Solana token",
  };
}

export function parseOhlcv(body: unknown): Candle[] {
  const list = (body as { data?: { attributes?: { ohlcv_list?: unknown } } })?.data?.attributes?.ohlcv_list;
  if (!Array.isArray(list)) return [];
  const candles: Candle[] = [];
  for (const row of list) {
    if (!Array.isArray(row) || row.length < 6) continue;
    const ts = asNumber(row[0]);
    const close = asNumber(row[4]);
    if (!(ts > 0) || !(close > 0)) continue;
    candles.push({
      ts,
      open: asNumber(row[1]),
      high: asNumber(row[2]),
      low: asNumber(row[3]),
      close,
      volume: asNumber(row[5]),
    });
  }
  return candles;
}

/**
 * Server-side CoinGecko Onchain client.
 * The API key is read from the environment inside this module and is only
 * attached to outbound pro-api requests. It is never returned to callers.
 */
export class CoinGeckoClient {
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;
  private readonly key: string;
  private readonly publicGapMs: number;
  private readonly proGapMs: number;
  private readonly backoffMs: number[];
  private readonly poolTtlMs: number;
  private readonly ohlcvTtlMs: number;
  private resolution: Resolution | null = null;
  private resolving: Promise<Resolution> | null = null;
  private authRejected = false;
  private forcedPublicUntil = 0;
  private cache = new TtlCache<unknown>(64);
  private inflight = new Map<string, Promise<unknown>>();
  private tail: Promise<void> = Promise.resolve();
  private nextAt = 0;
  private depth = 0;

  constructor(deps: CgDeps = {}) {
    this.fetchImpl = deps.fetchImpl ?? fetch;
    this.sleep = deps.sleep ?? defaultSleep;
    this.now = deps.now ?? Date.now;
    const env = deps.env ?? process.env;
    this.key = (env.COINGECKO_API_KEY ?? "").trim();
    this.publicGapMs = deps.publicGapMs ?? 2500;
    this.proGapMs = deps.proGapMs ?? 150;
    this.backoffMs = deps.backoffMs ?? [2000, 5000, 10000];
    this.poolTtlMs = deps.poolTtlMs ?? 120_000;
    this.ohlcvTtlMs = deps.ohlcvTtlMs ?? 60_000;
  }

  hasKey(): boolean {
    return this.key.length > 0;
  }

  async resolve(): Promise<Resolution> {
    if (!this.key) {
      this.resolution ??= { ...PUBLIC_RESOLUTION, probed: false };
      return this.resolution;
    }
    if (this.authRejected || this.now() < this.forcedPublicUntil) return { ...PUBLIC_RESOLUTION };
    if (this.resolution?.source === "coingecko") return this.resolution;
    this.resolving ??= this.resolveOnce().finally(() => {
      this.resolving = null;
    });
    return this.resolving;
  }

  private async resolveOnce(): Promise<Resolution> {
    try {
      await this.probeSecond();
      this.resolution = PRO_RESOLUTION;
    } catch (error) {
      if (error instanceof CgHttpError && this.shouldFallBack(error)) {
        this.downgrade(error);
      } else {
        throw error;
      }
    }
    return this.resolution ?? PUBLIC_RESOLUTION;
  }

  async getToken(mint: string): Promise<TokenMeta | null> {
    await this.resolve();
    try {
      const body = await this.getJson(`/networks/solana/tokens/${mint}`, this.poolTtlMs);
      return parseToken(body, mint);
    } catch (error) {
      if (error instanceof CgHttpError && error.status === 404) return null;
      if (error instanceof CgHttpError && this.usingPro() && this.shouldFallBack(error)) {
        this.downgrade(error);
        const body = await this.getJson(`/networks/solana/tokens/${mint}`, this.poolTtlMs);
        return parseToken(body, mint);
      }
      throw error;
    }
  }

  async getPools(mint: string): Promise<CgPool[]> {
    await this.resolve();
    const pages = [1, 2];
    const merged: CgPool[] = [];
    const seen = new Set<string>();
    for (const page of pages) {
      let body: unknown;
      try {
        body = await this.getJson(`/networks/solana/tokens/${mint}/pools?page=${page}`, this.poolTtlMs);
      } catch (error) {
        if (page === 1 && error instanceof CgHttpError && this.usingPro() && this.shouldFallBack(error)) {
          this.downgrade(error);
          body = await this.getJson(`/networks/solana/tokens/${mint}/pools?page=${page}`, this.poolTtlMs);
        } else if (error instanceof CgHttpError && error.status === 404) {
          break;
        } else {
          throw error;
        }
      }
      const pools = parsePools(body);
      if (!pools.length) break;
      for (const pool of pools) {
        if (seen.has(pool.address)) continue;
        seen.add(pool.address);
        merged.push(pool);
      }
      if (pools.length < 20) break;
    }
    return merged;
  }

  async getOhlcv(args: {
    pool: string;
    mint: string;
    timeframe: "second" | "minute";
    aggregate: number;
    bars: number;
    /** Window length in seconds. A mid-request fallback recomputes the bar count from this. */
    windowSeconds?: number;
  }): Promise<Candle[]> {
    await this.resolve();
    const timeframe = this.usingPro() ? args.timeframe : "minute";
    const aggregate = this.usingPro() ? args.aggregate : 1;
    const barSeconds = timeframe === "second" ? Math.max(1, aggregate) : 60 * Math.max(1, aggregate);
    const wanted =
      args.windowSeconds && args.windowSeconds > 0
        ? Math.max(2, Math.ceil(args.windowSeconds / barSeconds))
        : Math.max(2, args.bars);
    const collected = new Map<number, Candle>();
    let before: number | undefined;
    let pages = 0;
    const maxPages = Math.min(8, Math.ceil(wanted / 1000) + 1);

    while (collected.size < wanted && pages < maxPages) {
      const limit = Math.min(1000, wanted);
      const params = new URLSearchParams({
        aggregate: String(aggregate),
        limit: String(limit),
        currency: "usd",
        token: args.mint,
        include_empty_intervals: "true",
      });
      if (before !== undefined) params.set("before_timestamp", String(before));
      const path = `/networks/solana/pools/${args.pool}/ohlcv/${timeframe}?${params.toString()}`;
      let body: unknown;
      try {
        body = await this.getJson(path, this.ohlcvTtlMs);
      } catch (error) {
        if (pages === 0 && error instanceof CgHttpError && this.usingPro() && this.shouldFallBack(error)) {
          this.downgrade(error);
          return this.getOhlcv({ ...args, timeframe: "minute", aggregate: 1 });
        }
        throw error;
      }
      const candles = parseOhlcv(body);
      pages++;
      if (!candles.length) break;
      for (const candle of candles) collected.set(candle.ts, candle);
      const oldest = candles.reduce((min, candle) => Math.min(min, candle.ts), Number.POSITIVE_INFINITY);
      const nextBefore = oldest - 1;
      if (before !== undefined && nextBefore >= before) break;
      before = nextBefore;
      if (candles.length < limit) break;
    }

    return [...collected.values()].sort((a, b) => a.ts - b.ts);
  }

  private usingPro(): boolean {
    return Boolean(this.key) && !this.authRejected && this.now() >= this.forcedPublicUntil;
  }

  /** 401/403 stay on the public feed. A 429 or 5xx only steps aside for five minutes. */
  private downgrade(error: CgHttpError): void {
    if (error.status === 401 || error.status === 403) {
      this.authRejected = true;
      this.forcedPublicUntil = Number.POSITIVE_INFINITY;
    } else {
      this.forcedPublicUntil = this.now() + PUBLIC_COOLDOWN_MS;
    }
    this.resolution = { ...PUBLIC_RESOLUTION };
  }

  private shouldFallBack(error: unknown): boolean {
    return (
      error instanceof CgHttpError &&
      (error.status === 401 || error.status === 403 || error.status === 429 || error.status >= 500)
    );
  }

  private async probeSecond(): Promise<void> {
    const poolsBody = await this.getJson(`/networks/solana/tokens/${SOL_MINT}/pools?page=1`, this.poolTtlMs);
    const pools = parsePools(poolsBody);
    const candidate =
      pools.find((pool) => pool.baseMint === SOL_MINT && /USDC/i.test(pool.name))?.address ?? PROBE_POOL;
    const params = new URLSearchParams({
      aggregate: "1",
      limit: "2",
      currency: "usd",
      token: SOL_MINT,
      include_empty_intervals: "true",
    });
    await this.getJson(
      `/networks/solana/pools/${candidate}/ohlcv/second?${params.toString()}`,
      this.ohlcvTtlMs,
    );
  }

  private source(): DataSource {
    return this.usingPro() ? "coingecko" : "geckoterminal";
  }

  private async getJson(path: string, ttlMs: number): Promise<unknown> {
    const source = this.source();
    const url = `${source === "coingecko" ? PRO_ORIGIN : PUBLIC_ORIGIN}${path}`;
    const key = `${source}:${url}`;
    const cached = this.cache.get(key, this.now());
    if (cached !== undefined) return cached;
    const pending = this.inflight.get(key);
    if (pending) return pending;
    const task = this.schedule(source, () => this.fetchJson(url, source))
      .then((value) => {
        this.cache.set(key, value, this.now() + ttlMs);
        return value;
      })
      .finally(() => {
        this.inflight.delete(key);
      });
    this.inflight.set(key, task);
    return task;
  }

  private schedule<T>(source: DataSource, fn: () => Promise<T>): Promise<T> {
    const gap = source === "coingecko" ? this.proGapMs : this.publicGapMs;
    if (this.depth * gap > QUEUE_BUDGET_MS) {
      return Promise.reject(new CgHttpError("The data feed is busy. Try again in a moment.", 429));
    }
    this.depth += 1;
    const run = this.tail.then(async () => {
      try {
        const wait = this.nextAt - this.now();
        if (wait > 0) await this.sleep(wait);
        this.nextAt = this.now() + gap;
        return await fn();
      } finally {
        this.depth -= 1;
      }
    });
    this.tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async fetchJson(url: string, source: DataSource): Promise<unknown> {
    const headers: Record<string, string> = {
      Accept: source === "geckoterminal" ? "application/json;version=20230302" : "application/json",
      "User-Agent": "pool-leader/1.0",
    };
    if (source === "coingecko") headers["x-cg-pro-api-key"] = this.key;

    let lastError: unknown;
    const attempts = this.backoffMs.length + 1;
    for (let attempt = 0; attempt < attempts; attempt++) {
      try {
        const response = await this.fetchImpl(url, {
          headers,
          cache: "no-store",
          signal: AbortSignal.timeout(25_000),
        });
        if (response.status === 429 && attempt < attempts - 1) {
          const retryAfter = Number(response.headers.get("retry-after"));
          const wait = Number.isFinite(retryAfter) && retryAfter > 0
            ? Math.min(15_000, retryAfter * 1000)
            : this.backoffMs[attempt] ?? 1000;
          await this.sleep(wait);
          continue;
        }
        if (!response.ok) {
          throw new CgHttpError(await this.errorMessage(response), response.status);
        }
        return await response.json();
      } catch (error) {
        lastError = error;
        if (error instanceof CgHttpError) throw error;
        if (attempt < attempts - 1) {
          await this.sleep(this.backoffMs[attempt] ?? 1000);
          continue;
        }
      }
    }
    if (lastError instanceof Error) throw lastError;
    throw new CgHttpError("CoinGecko request failed", 502);
  }

  private async errorMessage(response: Response): Promise<string> {
    let detail = "";
    try {
      detail = (await response.text()).slice(0, 180).replace(/\s+/g, " ");
    } catch {
      detail = "";
    }
    if (response.status === 401 || response.status === 403) {
      return `CoinGecko refused the request (${response.status}). Falling back if a public source is available.`;
    }
    if (response.status === 429) return "CoinGecko rate limit reached after retries.";
    return detail ? `Upstream ${response.status}: ${detail}` : `Upstream ${response.status}`;
  }
}

let singleton: CoinGeckoClient | null = null;

export function getClient(): CoinGeckoClient {
  singleton ??= new CoinGeckoClient();
  return singleton;
}
