import { describe, expect, it } from "vitest";

import { selectPools, type RawPool } from "./filters";
import { SOL_MINT } from "./tokens";
import { buildPanel } from "./panel";
import { whoMovedFirst } from "./events";
import { cacheControlFor, cacheHeadersFor, samplingFor } from "./sampling";
import { discoveryStatus } from "./status";
import type { Resolution } from "./types";

const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const PUMP = "pumpCmXqMfrsAkQ5r49WcJnRayYRqmXz6ae8H7H9Dfn";
const USDT = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";
const USD1 = "USD1ttGY1N17NEEHLmELoaybftRBUSErhqYiQzvEmuB";
const PYUSD = "2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo";
const BSOL = "bSo13r4TkiE4KumL71LsHTPpL2euBYLFx6h9HP3piy1";
const JITOSOL = "J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn";
const MSOL = "mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So";
const FAKE_USDC = "FakeUSDCmint1111111111111111111111111111111";

function pool(partial: Partial<RawPool> & Pick<RawPool, "name" | "address">): RawPool {
  return {
    dex: "orca",
    baseMint: PUMP,
    quoteMint: USDC,
    liquidityUsd: 100_000,
    volume24hUsd: 80_000,
    ...partial,
  };
}

describe("pool filter", () => {
  it("keeps USD and SOL quotes, drops LST noise, and caps at six by liquidity", () => {
    const raw = [
      pool({ address: "a", name: "PUMP / USDC", liquidityUsd: 50_000 }),
      pool({ address: "b", name: "PUMP / SOL", quoteMint: SOL_MINT, liquidityUsd: 40_000 }),
      pool({ address: "c", name: "PUMP / bSOL", quoteMint: BSOL, liquidityUsd: 9_000_000 }),
      pool({ address: "d", name: "PUMP / JitoSOL", quoteMint: JITOSOL, liquidityUsd: 8_000_000 }),
      pool({ address: "e", name: "PUMP / POLLY", quoteMint: "PoLLYmint11111111111111111111111111111111111", liquidityUsd: 7_000_000 }),
      pool({ address: "f", name: "PUMP / USDC 0.25%", liquidityUsd: 30_000 }),
      pool({ address: "g", name: "OTHER / USDC", baseMint: "not-the-token", liquidityUsd: 1_000_000 }),
      pool({ address: "h", name: "PUMP / USDC", liquidityUsd: 10_000, volume24hUsd: 10_000 }),
      pool({ address: "i", name: "PUMP / USDT", quoteMint: USDT, liquidityUsd: 70_000 }),
      pool({ address: "j", name: "PUMP / SOL 0.05%", quoteMint: SOL_MINT, liquidityUsd: 60_000 }),
      pool({ address: "k", name: "PUMP / USD1", quoteMint: USD1, liquidityUsd: 55_000 }),
      pool({ address: "l", name: "PUMP / USDC", liquidityUsd: 45_000 }),
      pool({ address: "m", name: "PUMP / PYUSD", quoteMint: PYUSD, liquidityUsd: 35_000 }),
    ];
    const selected = selectPools(raw, PUMP);
    expect(selected.eligible).toBe(8);
    expect(selected.pools).toHaveLength(6);
    expect(selected.pools.map((item) => item.address)).toEqual(["i", "j", "k", "a", "l", "b"]);
    expect(selected.pools.some((item) => /bSOL|JitoSOL|POLLY/i.test(item.name))).toBe(false);
  });

  it("prefers a thinner pool when that is where the volume printed", () => {
    const raw = [
      pool({ address: "deep-quiet", name: "PUMP / USDC", liquidityUsd: 5_000_000, volume24hUsd: 30_000 }),
      pool({ address: "hot", name: "PUMP / USDC", liquidityUsd: 40_000, volume24hUsd: 6_000_000 }),
      pool({ address: "q2", name: "PUMP / SOL", liquidityUsd: 4_000_000, volume24hUsd: 25_000 }),
      pool({ address: "q3", name: "PUMP / USDT", liquidityUsd: 3_000_000, volume24hUsd: 24_000 }),
      pool({ address: "q4", name: "PUMP / USD1", liquidityUsd: 2_000_000, volume24hUsd: 23_000 }),
      pool({ address: "q5", name: "PUMP / PYUSD", liquidityUsd: 1_000_000, volume24hUsd: 22_000 }),
      pool({ address: "q6", name: "PUMP / USDC", liquidityUsd: 900_000, volume24hUsd: 21_000 }),
    ];
    const selected = selectPools(raw, PUMP);
    expect(selected.pools.map((item) => item.address)).toEqual(["hot", "deep-quiet", "q2", "q3", "q4", "q5"]);
  });

  it("gates a token with fewer than two comparable pools", () => {
    const selected = selectPools(
      [
        pool({ address: "only", name: "PUMP / USDC" }),
        pool({ address: "lst", name: "PUMP / mSOL", quoteMint: MSOL, liquidityUsd: 5_000_000 }),
      ],
      PUMP,
    );
    expect(selected.eligible).toBe(1);
    expect(selected.pools).toHaveLength(1);
  });

  it("matches quotes by canonical mint, so a counterfeit USDC is left out", () => {
    const selected = selectPools(
      [
        pool({ address: "real", name: "PUMP / USDC" }),
        pool({ address: "fake", name: "PUMP / USDC", quoteMint: FAKE_USDC, liquidityUsd: 9_000_000, volume24hUsd: 9_000_000 }),
        pool({ address: "unnamed", name: "PUMP", quoteMint: USDT }),
      ],
      PUMP,
    );
    expect(selected.pools.map((item) => item.address).sort()).toEqual(["real", "unnamed"]);
  });

  it("does not treat SOL/SOL as a dollar venue", () => {
    const selected = selectPools(
      [
        pool({ address: "usdc", name: "SOL / USDC", baseMint: SOL_MINT, liquidityUsd: 2_000_000 }),
        pool({ address: "sol", name: "SOL / SOL", baseMint: SOL_MINT, quoteMint: SOL_MINT, liquidityUsd: 9_000_000 }),
      ],
      SOL_MINT,
    );
    expect(selected.pools.map((item) => item.address)).toEqual(["usdc"]);
  });
});

describe("panel and events", () => {
  it("forward-fills holes and drops inactive pools", () => {
    const active = Array.from({ length: 10 }, (_, i) => ({ ts: i * 60, close: 10 + i, volume: 5 }));
    const quiet = Array.from({ length: 10 }, (_, i) => ({ ts: i * 60, close: 10, volume: i === 3 ? 1 : 0 }));
    const gappy = active.map((candle, i) => (i === 4 ? { ...candle, close: Number.NaN, volume: 0 } : candle));
    const panel = buildPanel([active, gappy, quiet], 60, 0.5);
    expect(panel.keep).toEqual([0, 1]);
    expect(panel.dropped).toEqual([{ index: 2, reason: "sparse_activity" }]);
    expect(panel.logP).toHaveLength(10);
    expect(panel.logP[4]![1]).toBeCloseTo(Math.log(13), 8);
  });

  it("keeps the other pools when one series has no candles", () => {
    const left = Array.from({ length: 8 }, (_, i) => ({ ts: i * 60, close: 2 + i, volume: 1 }));
    const right = left.map((candle) => ({ ...candle, close: candle.close + 0.1 }));
    const panel = buildPanel([left, [], right], 60, 0.5);
    expect(panel.keep).toEqual([0, 2]);
    expect(panel.dropped).toEqual([{ index: 1, reason: "no_candles" }]);
    expect(panel.logP[0]).toHaveLength(2);
  });

  it("reports a same-bar tie instead of a winner when venues move in one candle", () => {
    const T = 40;
    const logP = Array.from({ length: T }, (_, t) => (t >= 20 ? [0.01, 0.01, 0] : [0, 0, 0]));
    for (let t = 22; t < T; t++) logP[t]![2] = 0.01;
    const events = whoMovedFirst(logP, 1, 4);
    expect(events).toHaveLength(1);
    expect(events[0]!.simultaneous).toBe(true);
    expect(events[0]!.leaders).toEqual([0, 1]);
    expect(events[0]!.lagBars).toEqual([0, 0, 2]);
  });

  it("keeps the overlap of healthy pools when a short-lived sparse pool is dropped", () => {
    const healthyA = Array.from({ length: 60 }, (_, i) => ({ ts: i * 60, close: 10 + Math.sin(i), volume: 5 }));
    const healthyB = healthyA.map((candle) => ({ ...candle, close: candle.close + 0.01 }));
    const late = Array.from({ length: 8 }, (_, i) => ({ ts: (52 + i) * 60, close: 10, volume: 5 }));
    const panel = buildPanel([healthyA, healthyB, late], 60, 0.5, { startTs: 0, endTs: 59 * 60 });
    expect(panel.keep).toEqual([0, 1]);
    expect(panel.dropped).toEqual([{ index: 2, reason: "sparse_activity" }]);
    expect(panel.ts).toHaveLength(60);
  });

  it("trims candles outside the requested window", () => {
    const a = Array.from({ length: 70 }, (_, i) => ({ ts: i * 60, close: 10 + i, volume: 5 }));
    const b = a.map((candle) => ({ ...candle, close: candle.close + 1 }));
    const panel = buildPanel([a, b], 60, 0.5, { startTs: 5 * 60, endTs: 64 * 60 });
    expect(panel.ts[0]).toBe(300);
    expect(panel.ts[panel.ts.length - 1]).toBe(64 * 60);
    expect(panel.ts).toHaveLength(60);
  });

  it("carries a pool's last close to the window end instead of trimming every pool", () => {
    const a = Array.from({ length: 60 }, (_, i) => ({ ts: i * 60, close: 10 + i, volume: 5 }));
    const b = a.slice(0, 57).map((candle) => ({ ...candle, close: candle.close + 1 }));
    const panel = buildPanel([a, b], 60, 0.5, { startTs: 0, endTs: 59 * 60 });
    expect(panel.ts).toHaveLength(60);
    expect(panel.logP[59]![1]).toBeCloseTo(Math.log(67), 8);
  });

  it("names the venue that repriced one and two bars earlier", () => {
    const T = 80;
    const logP = Array.from({ length: T }, () => [0, 0, 0]);
    for (let t = 1; t < T; t++) logP[t] = [0, 0, 0];
    const jump = 0.01;
    logP[50]![0] = jump;
    logP[52]![1] = jump;
    logP[54]![2] = jump;
    for (let t = 51; t < T; t++) logP[t]![0] = jump;
    for (let t = 53; t < T; t++) logP[t]![1] = jump;
    for (let t = 55; t < T; t++) logP[t]![2] = jump;
    const events = whoMovedFirst(logP, 3, 6);
    expect(events.length).toBeGreaterThan(0);
    const event = events[0]!;
    expect(event.leader).toBe(0);
    expect(event.lagBars[0]).toBe(0);
    expect(event.lagBars[1]).toBe(2);
    expect(event.lagBars[2]).toBe(4);
  });
});

describe("sampling", () => {
  const analyst: Resolution = {
    source: "coingecko",
    timeframe: "second",
    aggregate: 1,
    barSeconds: 1,
    label: "1s (CoinGecko Analyst)",
    probed: true,
  };
  const pub: Resolution = {
    source: "geckoterminal",
    timeframe: "minute",
    aggregate: 1,
    barSeconds: 60,
    label: "1m (Public Fallback)",
    probed: true,
  };

  it("uses 1-second bars for a one-hour Analyst window and minutes otherwise", () => {
    expect(samplingFor(analyst, "1h")).toMatchObject({ timeframe: "second", aggregate: 1, barSeconds: 1, bars: 3600 });
    expect(samplingFor(analyst, "6h")).toMatchObject({ aggregate: 15, barSeconds: 15, bars: 1440 });
    expect(samplingFor(analyst, "24h")).toMatchObject({ aggregate: 30, barSeconds: 30 });
    expect(samplingFor(pub, "24h")).toMatchObject({
      source: "geckoterminal",
      timeframe: "minute",
      aggregate: 1,
      bars: 1440,
      label: "1m (Public Fallback)",
    });
  });
});

describe("leader badge", () => {
  it("stays contested when a third venue's upper bound still overlaps", () => {
    expect(discoveryStatus([0.4, 0.2, 0.05], [0.5, 0.35, 0.45], [0, 1, 2])).toBe("contested");
    expect(discoveryStatus([0.6, 0.2, 0.05], [0.7, 0.35, 0.4], [0, 1, 2])).toBe("leader");
  });
});

describe("cdn cache headers", () => {
  it("sets s-maxage and the Vercel CDN aliases so edge caching is not stripped", () => {
    const publicFeed = cacheHeadersFor("geckoterminal");
    expect(cacheControlFor("geckoterminal")).toBe(
      "public, s-maxage=60, stale-while-revalidate=300",
    );
    expect(publicFeed["Cache-Control"]).toBe(cacheControlFor("geckoterminal"));
    expect(publicFeed["CDN-Cache-Control"]).toBe(publicFeed["Cache-Control"]);
    expect(publicFeed["Vercel-CDN-Cache-Control"]).toBe(publicFeed["Cache-Control"]);
    expect(cacheControlFor("coingecko")).toBe(
      "public, s-maxage=30, stale-while-revalidate=120",
    );
  });
});

