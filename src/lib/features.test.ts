import { describe, expect, it } from "vitest";

import type { Candle } from "./cg";
import { aggregateCandles, analyseLevel, challengeBounds, compareLevels } from "./challenge";
import { corrThreshold, modelChecks, staleShare, subsampleStability, weakPairs } from "./diagnostics";
import { xcorrLeadLag } from "./econometrics";
import { mulberry32 } from "./econometrics/linalg";
import { whoMovedFirst } from "./events";
import { exportFileName, mapToCsv } from "./export";
import { buildInsight, formatMultiple } from "./insight";
import { buildPanel } from "./panel";
import { RateLimiter } from "./rate-limit";
import { crossingStep, venueStateAt } from "./replay";
import { CURATED_TOKENS, findCurated } from "./tokens";
import type { IdentificationSummary, MapResponse, VenueResult } from "./types";

function venue(partial: Partial<VenueResult> & { address: string; shortLabel: string }): VenueResult {
  return {
    dex: "dex",
    dexLabel: partial.shortLabel,
    name: "PUMP / USDC",
    label: partial.shortLabel,
    liquidityUsd: 100_000,
    volume24hUsd: 1_000_000,
    activity: 0.8,
    isLo: 0.1,
    isHi: 0.3,
    isMid: 0.2,
    isMidRaw: 0.2,
    ggCs: 0.2,
    leadScore: 0,
    meanAbsSpreadBps: 1,
    rank: 1,
    ...partial,
  };
}

/** The live PUMP 6h numbers from the review, so the wording is tested on a real shape. */
const REVIEW_VENUES = [
  venue({ address: "clmm", shortLabel: "Raydium CLMM", rank: 1, isMid: 0.34, isLo: 0.275, isHi: 0.523, liquidityUsd: 394_300 }),
  venue({ address: "humi", shortLabel: "HumidiFi", rank: 2, isMid: 0.304, isLo: 0.154, isHi: 0.56, liquidityUsd: 41_000 }),
  venue({ address: "pump", shortLabel: "PumpSwap", rank: 3, isMid: 0.217, isLo: 0.066, isHi: 0.442, liquidityUsd: 18_040_000 }),
  venue({ address: "orca", shortLabel: "Orca", rank: 4, isMid: 0.105, isLo: 0.001, isHi: 0.244, liquidityUsd: 2_000_000 }),
  venue({ address: "zero", shortLabel: "ZeroFi", rank: 5, isMid: 0.034, isLo: 0.004, isHi: 0.076, liquidityUsd: 56_000 }),
];

describe("plain-English insight", () => {
  it("calls out a liquidity gap and refuses to crown a contested leader", () => {
    const insight = buildInsight({ venues: REVIEW_VENUES, status: "contested", symbol: "PUMP" })!;
    expect(insight.deepest.label).toBe("PumpSwap");
    expect(insight.deepest.multiple).toBeCloseTo(18_040_000 / 394_300, 6);
    expect(formatMultiple(insight.deepest.multiple!)).toBe("46×");
    expect(insight.headline).toContain("deepest pool isn't ranked first");
    const text = insight.sentences.join(" ");
    expect(text).toContain("about 46× less liquidity than PumpSwap");
    expect(text).toContain("Raydium CLMM ranks first on the estimated information-share midpoint");
    expect(text).toContain("no pool is a definitive leader");
    expect(text).toContain("HumidiFi");
    expect(`${insight.headline} ${text}`).not.toMatch(/\bwinner\b|\bleads price discovery\b/);
  });

  it("only says leader when the bounds clear every rival", () => {
    const venues = [
      venue({ address: "a", shortLabel: "Orca", rank: 1, isMid: 0.7, isLo: 0.6, isHi: 0.75, liquidityUsd: 400_000 }),
      venue({ address: "b", shortLabel: "PumpSwap", rank: 2, isMid: 0.3, isLo: 0.25, isHi: 0.4, liquidityUsd: 2_000_000 }),
    ];
    const insight = buildInsight({ venues, status: "leader", symbol: "X" })!;
    expect(insight.headline).toBe("The deepest pool isn't the leader.");
    expect(insight.sentences[1]).toContain("60.0%");
    expect(insight.sentences[1]).toContain("40.0%");
  });

  it("handles the deepest pool ranking first and reports rank agreement", () => {
    const venues = [
      venue({ address: "a", shortLabel: "PumpSwap", rank: 1, isMid: 0.6, isLo: 0.3, isHi: 0.7, liquidityUsd: 9_000_000 }),
      venue({ address: "b", shortLabel: "Orca", rank: 2, isMid: 0.4, isLo: 0.3, isHi: 0.7, liquidityUsd: 1_000_000 }),
    ];
    const insight = buildInsight({ venues, status: "contested", symbol: "X" })!;
    expect(insight.headline).toBe("The deepest pool ranks first, but the race is contested.");
    expect(insight.deepest.multiple).toBeNull();
    expect(insight.rankAgreement).toEqual({ same: 2, total: 2 });
  });

  it("surfaces failed model checks", () => {
    const insight = buildInsight({
      venues: REVIEW_VENUES,
      status: "contested",
      symbol: "PUMP",
      checks: [{ id: "x", label: "Sub-window stability", value: "", pass: false, note: "" }],
    })!;
    expect(insight.quality).toEqual({ pass: false, failed: ["Sub-window stability"] });
  });
});

function gaussian(rng: () => number): number {
  let u = 0;
  let v = 0;
  while (u === 0) u = rng();
  while (v === 0) v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/** Venue 0 sees the shock at t, venue 1 at t+1, venue 2 at t+2, plus noise. Log prices around 0. */
function synthetic(length: number, seed = 7): number[][] {
  const rng = mulberry32(seed);
  const latent = [0];
  for (let t = 1; t < length + 2; t++) latent.push(latent[t - 1]! + gaussian(rng) * 1e-3);
  return Array.from({ length }, (_, i) => {
    const t = i + 2;
    return [latent[t]!, latent[t - 1]!, latent[t - 2]!].map((value) => value + gaussian(rng) * 2e-4);
  });
}

describe("diagnostics", () => {
  it("uses the larger of 0.05 and the white-noise band", () => {
    expect(corrThreshold(100)).toBeCloseTo(0.2, 10);
    expect(corrThreshold(10_000)).toBe(0.05);
    expect(corrThreshold(0)).toBe(1);
    expect(weakPairs([[1, 0.03], [-0.5, 1]], 0.05)).toEqual([
      [false, true],
      [false, false],
    ]);
  });

  it("counts stale pool-bars", () => {
    expect(staleShare([[true, false], [false, false]])).toBe(0.75);
    expect(staleShare([])).toBe(0);
  });

  it("re-estimates contiguous sub-windows and agrees on a clear leader", () => {
    const logP = synthetic(3000);
    const stability = subsampleStability(logP, 1, 3);
    expect(stability.blocks).toBe(3);
    expect(stability.barsPerBlock).toBe(1000);
    expect(stability.identified).toBe(3);
    expect(stability.leaders).toEqual([0, 0, 0]);
    expect(stability.spread).not.toBeNull();
    expect(stability.mids[0]).toHaveLength(3);
  });

  it("does not report variability when blocks are too short", () => {
    const stability = subsampleStability(synthetic(60), 60, 3);
    expect(stability.identified).toBe(0);
    expect(stability.spread).toBeNull();
  });

  it("flags model checks from identification numbers", () => {
    const identification: IdentificationSummary = {
      identified: true,
      reason: null,
      alphaSingular: [0.2],
      omegaConditionInverse: 0.3,
      trendScale: 1,
      maxRelativeJitter: 0,
      spreadAdf: [-12, -2.9],
    };
    const checks = modelChecks({ identification, ggReliable: false, weakErrorCorrection: false, nObs: 1440, lags: 2, nPools: 5 });
    const byId = Object.fromEntries(checks.map((check) => [check.id, check.pass]));
    expect(byId.cointegration).toBe(false);
    expect(byId.identified).toBe(true);
    expect(byId.gg).toBe(false);
    expect(byId.sample).toBe(true);
    expect(byId.stability).toBeUndefined();
  });

  it("reports the peak correlation at the best lag", () => {
    const logP = synthetic(2000);
    const lead = xcorrLeadLag(logP, 5);
    expect(lead.sampleSize).toBe(1999);
    expect(lead.bestLag[0]![1]).toBe(1);
    expect(lead.peakCorr[0]![1]).toBeGreaterThan(0.5);
    expect(lead.peakCorr[1]![1]).toBe(1);
  });
});

describe("replay details", () => {
  it("separates traded-below-threshold from no trade and keeps the price path", () => {
    const T = 30;
    const logP = Array.from({ length: T }, (_, t) => [t >= 15 ? 0.02 : 0, t >= 17 ? 0.02 : 0, t >= 16 ? 0.001 : 0, 0]);
    const traded = Array.from({ length: T }, (_, t) => [true, true, t === 16, false]);
    const [event] = whoMovedFirst(logP, 1, 4, traded);
    expect(event!.leader).toBe(0);
    expect(event!.thresholdBps).toBeCloseTo(80, 6);
    expect(event!.direction).toBe(1);
    expect(event!.states).toEqual(["crossed", "crossed", "below_threshold", "no_trade"]);
    expect(event!.lagBars).toEqual([0, 2, null, null]);
    expect(event!.path[0]).toHaveLength(event!.toPrice - event!.fromPrice + 1);
    expect(event!.path[0]![event!.path[0]!.length - 1]).toBeCloseTo(200, 6);
    // The UI's crossing step agrees with the detector.
    const steps = event!.path.map((row) => crossingStep(row, event!.thresholdBps, event!.direction));
    expect(steps[1]! - steps[0]!).toBe(2);
    expect(steps[2]).toBeNull();
  });

  it("animates states and only resolves non-movers at the end", () => {
    expect(venueStateAt(1, 3, "crossed", 8)).toBe("waiting");
    expect(venueStateAt(3, 3, "crossed", 8)).toBe("crossed");
    expect(venueStateAt(5, null, "no_trade", 8)).toBe("waiting");
    expect(venueStateAt(8, null, "no_trade", 8)).toBe("no_trade");
    expect(venueStateAt(8, null, "below_threshold", 8)).toBe("below_threshold");
    expect(crossingStep([0, -50, -60], 40, -1)).toBe(1);
    expect(crossingStep([0, 10], 0, 1)).toBeNull();
  });

  it("marks bars with volume in the panel's traded mask", () => {
    const a = Array.from({ length: 6 }, (_, i) => ({ ts: i * 60, close: 10 + i, volume: i % 2 }));
    const b = Array.from({ length: 6 }, (_, i) => ({ ts: i * 60, close: 5, volume: 1 }));
    const panel = buildPanel([a, b], 60, 0);
    expect(panel.traded.map((row) => row[0])).toEqual([false, true, false, true, false, true]);
    expect(panel.traded.every((row) => row[1])).toBe(true);
  });
});

describe("exports", () => {
  const map: MapResponse = {
    gated: false,
    token: { mint: "pumpCmXqMfrsAkQ5r49WcJnRayYRqmXz6ae8H7H9Dfn", symbol: "PUMP", name: "Pump", curated: true },
    pools: [],
    venues: [
      venue({ address: "B", shortLabel: "Orca", rank: 2, name: 'PUMP / "SOL", x' }),
      venue({ address: "A", shortLabel: "PumpSwap", rank: 1, quoteSymbol: "USDC" }),
    ],
    status: "contested",
    meta: {
      resolution: { source: "coingecko", timeframe: "second", aggregate: 15, barSeconds: 15, label: "15s (CoinGecko Analyst)", probed: true },
      window: "6h",
      nObs: 1440,
      lags: 2,
      nPerms: 120,
      ggReliable: true,
      weakErrorCorrection: false,
      refAddress: "A",
      boundWidth: 0.269,
      caveat: "",
      coverage: { requestedStart: 0, requestedEnd: 21600, actualStart: 0, actualEnd: 21600, expectedBars: 1440, bars: 1440, fraction: 1 },
      identification: { identified: true, reason: null, alphaSingular: [], omegaConditionInverse: 1, trendScale: 1, maxRelativeJitter: 0, spreadAdf: [] },
    },
  };

  it("writes a self-describing CSV ranked by information share", () => {
    const csv = mapToCsv(map);
    const lines = csv.trim().split("\n");
    expect(lines[0]).toContain("Data by CoinGecko API");
    expect(csv).toContain("# resolution,15s (CoinGecko Analyst),bar_seconds=15");
    const header = lines.findIndex((line) => line.startsWith("rank,"));
    expect(lines[header + 1]!.startsWith("1,PumpSwap")).toBe(true);
    expect(lines[header + 1]).toContain(",ref");
    expect(lines[header + 2]).toContain('"PUMP / ""SOL"", x"');
  });

  it("names files by symbol, window and end time", () => {
    expect(exportFileName(map, "json")).toBe("pool-leader-PUMP-6h-19700101-0600Z.json");
  });
});

describe("quota protection", () => {
  it("allows a burst then refuses until the window resets", () => {
    const limiter = new RateLimiter(2, 60_000);
    expect(limiter.check("ip", 0).ok).toBe(true);
    expect(limiter.check("ip", 1).ok).toBe(true);
    const refused = limiter.check("ip", 2);
    expect(refused.ok).toBe(false);
    expect(refused.retryAfter).toBe(60);
    expect(limiter.check("other", 3).ok).toBe(true);
    expect(limiter.check("ip", 60_000).ok).toBe(true);
  });
});

describe("token search", () => {
  it("matches curated symbols and names case-insensitively", () => {
    expect(findCurated("pump")?.symbol).toBe("PUMP");
    expect(findCurated(CURATED_TOKENS[2]!.name.toUpperCase())?.mint).toBe(CURATED_TOKENS[2]!.mint);
    expect(findCurated("   ")).toBeUndefined();
    expect(findCurated("zzzz-not-a-token")).toBeUndefined();
  });
});

function candlesFrom(logP: number[][], venue: number, startTs: number): Candle[] {
  return logP.map((row, i) => {
    const close = Math.exp(row[venue]!);
    return { ts: startTs + i, open: close, high: close, low: close, close, volume: 1 };
  });
}

describe("resolution challenge", () => {
  it("re-buckets candles to the last close and summed volume", () => {
    const rows: Candle[] = [0, 1, 14, 15, 29, 30].map((ts) => ({ ts, open: ts, high: ts + 1, low: ts - 1, close: ts, volume: 1 }));
    const out = aggregateCandles(rows, 15);
    expect(out.map((row) => row.ts)).toEqual([0, 15, 30]);
    expect(out[0]).toMatchObject({ close: 14, volume: 3, high: 15, low: -1, open: 0 });
    expect(out[1]).toMatchObject({ close: 29, volume: 2 });
    expect(aggregateCandles(rows, 1)).toEqual(rows);
  });

  it("ends on the last finished minute so every bar size tiles the window", () => {
    const bounds = challengeBounds(Date.UTC(2026, 11, 4, 18, 59, 31), 3600);
    expect((bounds.endTs + 1) % 60).toBe(0);
    expect(bounds.endTs + 1).toBe(Date.UTC(2026, 11, 4, 18, 59, 0) / 1000);
    expect(bounds.endTs + 1 - bounds.startTs).toBe(3600);
  });

  it("fits identical pools at each bar size and compares bound widths honestly", () => {
    const logP = synthetic(3600, 11);
    const start = 1_800_000_000 - (1_800_000_000 % 60);
    const bounds = { startTs: start, endTs: start + 3599 };
    const pools = [0, 1, 2].map((index) => ({ address: `p${index}`, shortLabel: `P${index}` }));
    const series = pools.map((_, index) => candlesFrom(logP, index, start));
    const fine = analyseLevel(series, 1, bounds, pools);
    const coarse = analyseLevel(series.map((rows) => aggregateCandles(rows, 60)), 60, bounds, pools);
    expect(fine.ok).toBe(true);
    expect(fine.nObs).toBe(3600);
    expect(coarse.nObs).toBe(60);
    expect(fine.venues!.find((item) => item.rank === 1)!.address).toBe("p0");
    if (coarse.ok) {
      const comparison = compareLevels(fine, coarse);
      expect(comparison.boundWidthChangePp).toBeCloseTo(((coarse.boundWidth ?? 0) - (fine.boundWidth ?? 0)) * 100, 10);
    } else {
      expect(coarse.reason).toBeTruthy();
      expect(compareLevels(fine, coarse)).toEqual({ boundWidthChangePp: null, leaderChanged: null, rankChanges: [] });
    }
  });

  it("reports too few bars instead of inventing shares", () => {
    const logP = synthetic(20);
    const pools = [0, 1, 2].map((index) => ({ address: `p${index}`, shortLabel: `P${index}` }));
    const level = analyseLevel(pools.map((_, index) => candlesFrom(logP, index, 0)), 1, { startTs: 0, endTs: 19 }, pools);
    expect(level.ok).toBe(false);
    expect(level.reason).toMatch(/too few/);
    expect(level.venues).toBeUndefined();
  });
});
