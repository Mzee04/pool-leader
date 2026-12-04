import { describe, expect, it } from "vitest";

import { CoinGeckoClient, DeadlineError, FeedChangedError, MAX_BARS_PER_POOL, PAGE_LIMIT } from "./cg";
import { mulberry32 } from "./econometrics/linalg";
import { fakeFeed, type FakePool } from "./feed.fixture";
import { formatCardTime } from "./card";
import { readCardQuery } from "./card-sign";
import { analysisBounds, buildMap, uniqueLabels } from "./map";
import { SCHEMA_VERSION } from "./schema";
import { samplingFor } from "./sampling";
import { CURATED_TOKENS, SOL_MINT, base58ByteLength, isSolanaMint } from "./tokens";
import type { Resolution, WindowId } from "./types";

const PUMP = "pumpCmXqMfrsAkQ5r49WcJnRayYRqmXz6ae8H7H9Dfn";
const JUP = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const PENGU = "2zMMhcVQEXDtdE6vsFS7S7D5oUodfJHE8vd1gnBouauv";
const RAY = "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R";
const NOW = 1_800_000_030; // mid-bar on purpose: the bar opened at …000 is unfinished.

function gaussian(rng: () => number): number {
  let u = 0;
  let v = 0;
  while (u === 0) u = rng();
  while (v === 0) v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/** Latent random walk per bar; venue `delay` bars behind it, plus small noise. Cointegrated by construction. */
function market(bar: number, seed: number) {
  const rng = mulberry32(seed);
  const latent = new Map<number, number>();
  const noise = new Map<string, number>();
  const base = Math.floor(NOW / bar) * bar - 200_000 * bar;
  const level = (k: number): number => {
    if (k <= 0) return 0;
    let value = latent.get(k);
    if (value === undefined) {
      let last = 0;
      for (let i = 1; i <= k; i++) {
        const known = latent.get(i);
        if (known !== undefined) {
          last = known;
          continue;
        }
        last += gaussian(rng) * 0.002;
        latent.set(i, last);
      }
      value = latent.get(k)!;
    }
    return value;
  };
  return (delay: number) => (ts: number) => {
    const k = Math.round((ts - base) / bar);
    const key = `${delay}:${k}`;
    let n = noise.get(key);
    if (n === undefined) {
      n = gaussian(rng) * 0.0003;
      noise.set(key, n);
    }
    return 2 * Math.exp(level(k - delay) + n);
  };
}

function client(fetchImpl: typeof fetch, key?: string, extra: Partial<ConstructorParameters<typeof CoinGeckoClient>[0]> = {}) {
  return new CoinGeckoClient({
    fetchImpl,
    env: key ? { COINGECKO_API_KEY: key } : {},
    publicGapMs: 0,
    proGapMs: 0,
    sleep: async () => undefined,
    backoffMs: [0],
    now: () => NOW * 1000,
    ...extra,
  });
}

function address(tag: string): string {
  return `${tag}${"1".repeat(Math.max(0, 40 - tag.length))}`.slice(0, 40);
}

describe("analysis window", () => {
  it("analyses exactly the requested 24h public window and never the unfinished bar", async () => {
    const price = market(60, 11);
    const pools: FakePool[] = [
      { address: address("Pa"), dex: "orca", price: price(0) },
      { address: address("Pb"), dex: "raydium", price: price(1) },
      { address: address("Pc"), dex: "meteora", price: price(2) },
    ];
    const feed = fakeFeed({ mint: PUMP, pools, nowSec: () => NOW });
    const map = await buildMap(PUMP, "24h", client(feed.fetchImpl));
    const bounds = analysisBounds(NOW * 1000, 60, 1440);
    expect(bounds.endTs).toBe(Math.floor(NOW / 60) * 60 - 60);
    expect(map.meta?.coverage).toMatchObject({
      expectedBars: 1440,
      bars: 1440,
      fraction: 1,
      requestedStart: bounds.startTs,
      requestedEnd: bounds.endTs + 60,
      actualStart: bounds.startTs,
      actualEnd: bounds.endTs + 60,
    });
    expect(map.meta?.nObs ?? map.coverage?.bars).toBe(1440);
    const ohlcv = feed.calls.filter((url) => url.includes("/ohlcv/"));
    const limits = ohlcv.map((url) => new URL(url).searchParams.get("limit"));
    expect(limits.filter((limit) => limit === "1000")).toHaveLength(3);
    expect(limits.filter((limit) => limit === "440")).toHaveLength(3);
    expect(ohlcv.every((url) => Number(new URL(url).searchParams.get("before_timestamp")) <= bounds.endTs)).toBe(true);
  });

  it("keeps every offered window inside the per-pool page budget", () => {
    const resolutions: Resolution[] = [
      { source: "geckoterminal", timeframe: "minute", aggregate: 1, barSeconds: 60, label: "", probed: true },
      { source: "coingecko", timeframe: "second", aggregate: 1, barSeconds: 1, label: "", probed: true },
    ];
    for (const resolution of resolutions) {
      for (const windowId of ["1h", "6h", "24h"] as WindowId[]) {
        const sampling = samplingFor(resolution, windowId);
        expect(sampling.bars * sampling.barSeconds).toBe({ "1h": 3600, "6h": 21_600, "24h": 86_400 }[windowId]);
        expect(sampling.bars).toBeLessThanOrEqual(MAX_BARS_PER_POOL);
        expect(Math.ceil(sampling.bars / PAGE_LIMIT)).toBeLessThanOrEqual(4);
      }
    }
  });

  it("does not let a dropped short-lived pool shrink the healthy pools' sample", async () => {
    const price = market(60, 5);
    const end = Math.floor(NOW / 60) * 60 - 60;
    const pools: FakePool[] = [
      { address: address("Ha"), dex: "orca", price: price(0) },
      { address: address("Hb"), dex: "raydium", price: price(1) },
      { address: address("Sp"), dex: "zerofi", price: price(0), firstTs: end - 7 * 60 },
    ];
    const feed = fakeFeed({ mint: JUP, pools, nowSec: () => NOW, honourLimit: true });
    const map = await buildMap(JUP, "1h", client(feed.fetchImpl));
    expect(map.reason).not.toBe("short_sample");
    expect(map.omitted?.map((pool) => pool.address)).toEqual([address("Sp")]);
    expect(map.meta?.coverage.bars ?? map.coverage?.bars).toBe(60);
  });
});

describe("headline share and ordering bounds share one scale", () => {
  it("keeps every venue's share inside its own bounds and the shares summing to 100%", async () => {
    const price = market(60, 5);
    const pools: FakePool[] = [
      { address: address("Ha"), dex: "orca", price: price(0) },
      { address: address("Hb"), dex: "raydium", price: price(1) },
      { address: address("Hc"), dex: "meteora", price: price(2) },
    ];
    const feed = fakeFeed({ mint: RAY, pools, nowSec: () => NOW, honourLimit: true });
    const map = await buildMap(RAY, "1h", client(feed.fetchImpl));
    expect(map.gated).toBeFalsy();
    for (const venue of map.venues) {
      expect(venue.isLo).toBeLessThanOrEqual(venue.isMid + 1e-12);
      expect(venue.isMid).toBeLessThanOrEqual(venue.isHi + 1e-12);
      expect(venue.isLoRaw).toBeDefined();
      expect(venue.isLo).toBeCloseTo((venue.isLoRaw ?? 0) / (map.meta?.boundScale ?? 1), 10);
    }
    expect(map.venues.reduce((sum, venue) => sum + venue.isMid, 0)).toBeCloseTo(1, 8);
  });
});

describe("duplicate pools on one DEX", () => {
  it("never labels an analysed pool and an omitted pool of the same DEX and pair alike", async () => {
    const price = market(60, 5);
    const end = Math.floor(NOW / 60) * 60 - 60;
    const pools: FakePool[] = [
      { address: address("Ha"), dex: "orca", price: price(0) },
      { address: address("Mk"), dex: "meteora", price: price(1) },
      { address: address("Mo"), dex: "meteora", price: price(0), firstTs: end - 7 * 60 },
    ];
    const feed = fakeFeed({ mint: PUMP, pools, nowSec: () => NOW, honourLimit: true });
    const map = await buildMap(PUMP, "1h", client(feed.fetchImpl));
    expect(map.schemaVersion).toBe(SCHEMA_VERSION);
    expect(map.omitted?.map((pool) => pool.address)).toEqual([address("Mo")]);
    const names = [...map.venues.map((venue) => venue.displayName), ...(map.omitted ?? []).map((pool) => pool.displayName)];
    expect(new Set(names).size).toBe(names.length);
    const kept = map.venues.find((venue) => venue.address === address("Mk"))!;
    expect(kept.displayName).toContain("…)");
    expect(kept.shortLabel).not.toBe("Meteora");
    expect(map.omitted![0]!.displayName).toContain("…)");
    expect(map.omitted![0]!.displayName).not.toBe(kept.displayName);
    expect(map.pools.every((pool) => pool.displayName)).toBe(true);
  });

  it("stamps gated responses with the schema too", async () => {
    const price = market(60, 5);
    const feed = fakeFeed({ mint: PUMP, pools: [{ address: address("Ha"), dex: "orca", price: price(0) }], nowSec: () => NOW, honourLimit: true });
    const map = await buildMap(PUMP, "6h", client(feed.fetchImpl));
    expect(map.gated).toBe(true);
    expect(map.schemaVersion).toBe(SCHEMA_VERSION);
  });
});

describe("identification gate", () => {
  it("never names a leader when prices are flat", async () => {
    const pools: FakePool[] = [
      { address: address("Fa"), dex: "orca", price: () => 1.5 },
      { address: address("Fb"), dex: "raydium", price: () => 1.5 },
    ];
    const feed = fakeFeed({ mint: PENGU, pools, nowSec: () => NOW });
    const map = await buildMap(PENGU, "1h", client(feed.fetchImpl));
    expect(map.gated).toBe(true);
    expect(map.reason).toBe("unidentified");
    expect(map.identification?.reason).toBe("no_innovations");
    expect(map.status).toBeUndefined();
    expect(map.venues).toHaveLength(0);
  });
});

describe("paid feed fallback", () => {
  it("restarts the whole panel on the public minute feed when a later paid page fails", async () => {
    const price = market(1, 21);
    const minute = market(60, 21);
    const pools: FakePool[] = [
      { address: address("Ka"), dex: "orca", price: price(0) },
      { address: address("Kb"), dex: "raydium", price: price(1) },
    ];
    const end = Math.floor(NOW / 1) - 1;
    const feed = fakeFeed({
      mint: RAY,
      pools,
      nowSec: () => NOW,
      honourLimit: true,
      intercept: (url) => {
        if (url.host === "pro-api.coingecko.com" && url.pathname.endsWith("/ohlcv/second")) {
          const before = url.searchParams.get("before_timestamp");
          if (before !== null && Number(before) < end) return new Response("{}", { status: 503 });
        }
        if (url.host === "api.geckoterminal.com" && url.pathname.endsWith("/ohlcv/minute")) {
          // Serve minute bars from a matching cointegrated pair.
          return null;
        }
        return null;
      },
    });
    // Public minute prices come from the same fake, but at 60s spacing.
    pools[0]!.price = (ts) => (ts % 60 === 0 ? minute(0)(ts) : price(0)(ts));
    pools[1]!.price = (ts) => (ts % 60 === 0 ? minute(1)(ts) : price(1)(ts));
    const map = await buildMap(RAY, "1h", client(feed.fetchImpl, "analyst-key"));
    expect(map.meta?.resolution ?? null).not.toBeNull();
    expect(map.meta!.resolution).toMatchObject({ source: "geckoterminal", timeframe: "minute", barSeconds: 60 });
    expect(map.meta!.coverage.bars).toBe(60);
    const publicSecond = feed.calls.filter((url) => url.includes("api.geckoterminal.com") && url.includes("/ohlcv/second"));
    expect(publicSecond).toHaveLength(0);
    expect(feed.calls.some((url) => url.includes("pro-api") && url.includes("/ohlcv/second"))).toBe(true);
  });

  it("signals a feed change instead of returning stitched candles", async () => {
    const price = market(1, 3);
    const end = NOW - 1;
    const feed = fakeFeed({
      mint: PUMP,
      pools: [{ address: address("Ga"), price: price(0) }],
      nowSec: () => NOW,
      honourLimit: true,
      intercept: (url) =>
        url.host === "pro-api.coingecko.com" &&
        url.pathname.endsWith("/ohlcv/second") &&
        url.searchParams.get("before_timestamp") !== null &&
        Number(url.searchParams.get("before_timestamp")) < end
          ? new Response("{}", { status: 503 })
          : null,
    });
    const c = client(feed.fetchImpl, "analyst-key");
    expect((await c.resolve()).source).toBe("coingecko");
    await expect(
      c.getOhlcv({ pool: address("Ga"), mint: PUMP, source: "coingecko", timeframe: "second", aggregate: 1, startTs: end - 3599, endTs: end }),
    ).rejects.toBeInstanceOf(FeedChangedError);
    expect((await c.resolve()).source).toBe("geckoterminal");
  });

  it("treats a failed 1-second probe (404 on the probe pool) as no 1-second support", async () => {
    const feed = fakeFeed({
      mint: PUMP,
      pools: [],
      nowSec: () => NOW,
      intercept: (url) => (url.pathname.endsWith("/ohlcv/second") ? new Response("{}", { status: 404 }) : null),
    });
    const resolution = await client(feed.fetchImpl, "analyst-key").resolve();
    expect(resolution).toMatchObject({ source: "geckoterminal", timeframe: "minute" });
  });

  it("stops before the time budget instead of running past it", async () => {
    let now = NOW * 1000;
    const feed = fakeFeed({ mint: PUMP, pools: [{ address: address("Da"), price: () => 1 }], nowSec: () => Math.floor(now / 1000), honourLimit: true });
    const c = client(feed.fetchImpl, undefined, {
      publicGapMs: 30_000,
      now: () => now,
      sleep: async (ms) => {
        now += ms;
      },
    });
    const end = Math.floor(NOW / 60) * 60 - 60;
    await expect(
      c.getOhlcv({ pool: address("Da"), mint: PUMP, source: "geckoterminal", timeframe: "minute", aggregate: 1, startTs: end - 1499 * 60, endTs: end, deadlineAt: now + 10_000 }),
    ).rejects.toBeInstanceOf(DeadlineError);
  });
});

describe("mint validation and labels", () => {
  it("requires a base58 string that decodes to exactly 32 bytes", () => {
    for (const token of CURATED_TOKENS) expect(base58ByteLength(token.mint)).toBe(32);
    expect(isSolanaMint(SOL_MINT)).toBe(true);
    expect(isSolanaMint("z".repeat(44))).toBe(false);
    expect(isSolanaMint("2".repeat(32))).toBe(false);
    expect(isSolanaMint("0OIl".repeat(10))).toBe(false);
  });

  it("gives duplicate DEXes unique chart labels", () => {
    const labels = uniqueLabels([
      { dex: "meteora", address: "AAAAbbbb1", quoteSymbol: "USDC" },
      { dex: "meteora", address: "CCCCdddd1", quoteSymbol: "SOL" },
      { dex: "orca", address: "EEEE", quoteSymbol: "USDC" },
      { dex: "meteora", address: "AAAAzzzz1", quoteSymbol: "USDC" },
    ]);
    expect(new Set(labels).size).toBe(4);
    expect(labels[2]).toBe("Orca");
    expect(labels[0]).toContain("Meteora USDC");
  });
});

describe("the share card is built from the result it is returned with", () => {
  it("lists every pool, matches the venues exactly, and carries a signed query the PNG route accepts", async () => {
    const price = market(60, 5);
    const pools: FakePool[] = [
      { address: address("Qa"), dex: "orca", price: price(0) },
      { address: address("Qb"), dex: "raydium", price: price(1) },
      { address: address("Qc"), dex: "meteora", price: price(2) },
      { address: address("Qd"), dex: "zerofi", price: price(3) },
    ];
    const feed = fakeFeed({ mint: JUP, pools, nowSec: () => NOW, honourLimit: true });
    const map = await buildMap(JUP, "6h", client(feed.fetchImpl));
    expect(map.reason).toBeUndefined();
    expect(map.gated).toBe(false);
    const { card, query } = map.share!;
    const ordered = map.venues.slice().sort((a, b) => a.rank - b.rank);
    expect(card.rows).toHaveLength(ordered.length);
    expect(card.rows.map((row) => [row.label, row.share])).toEqual(ordered.map((venue) => [venue.shortLabel, venue.isMid]));
    expect(card.rows.reduce((sum, row) => sum + row.share, 0) + (card.more?.share ?? 0)).toBeCloseTo(1, 6);
    const params = new URLSearchParams(query);
    expect(readCardQuery(params.get("card"), params.get("sig"))).toEqual(card);
    expect(card.params).toContain(formatCardTime(map.meta!.coverage.actualEnd));
  });
});
