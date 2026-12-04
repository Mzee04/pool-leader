import { describe, expect, it } from "vitest";

import { barShares, blockLabels, inversePairs, leadershipSummary, staleShare, subsampleStability, thresholdRange, weakPairs } from "./diagnostics";
import { aicOf, selectLag, vecmFit, xcorrLeadLag } from "./econometrics";
import { mulberry32 } from "./econometrics/linalg";
import { whoMovedFirst } from "./events";
import { buildInsight, liquidityComparisonText, rankAgreementText } from "./insight";
import { buildPanel } from "./panel";
import { FRESH_MIN_AGE_MS, runChallenge } from "./challenge";
import { sharedStoreFromEnv, SharedRateLimiter } from "./shared-limit";
import { SCHEMA_VERSION } from "./schema";
import { isDemoSnapshot } from "./snapshot";
import { venueStateAt } from "./replay";
import type { MapResponse, SubsampleStability, VenueResult } from "./types";

function gaussian(rng: () => number): number {
  let u = 0;
  let v = 0;
  while (u === 0) u = rng();
  while (v === 0) v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/** Independent AR(1)-ish log-price columns: no cross-dependence by construction. */
function independent(length: number, columns: number, seed: number): number[][] {
  const rng = mulberry32(seed);
  const rows: number[][] = [];
  const state = new Array<number>(columns).fill(0);
  const last = new Array<number>(columns).fill(0);
  for (let t = 0; t < length; t++) {
    for (let j = 0; j < columns; j++) {
      state[j] = 0.4 * state[j]! + gaussian(rng) * 1e-3;
      last[j] = last[j]! + state[j]!;
    }
    rows.push([...last]);
  }
  return rows;
}

/** One common random walk seen by three venues with 0, 1 and 2 bars of delay. */
function delayed(length: number, seed = 11): number[][] {
  const rng = mulberry32(seed);
  const latent = [0];
  for (let t = 1; t < length + 2; t++) latent.push(latent[t - 1]! + gaussian(rng) * 1e-3);
  return Array.from({ length }, (_, i) => {
    const t = i + 2;
    return [latent[t]!, latent[t - 1]!, latent[t - 2]!].map((value) => value + gaussian(rng) * 2e-4);
  });
}

describe("correlation threshold that accounts for the lag search", () => {
  const data = independent(600, 3, 5);

  it("is higher than the single-lag 2/sqrt(N) band, because it takes the best of many lags", () => {
    const result = xcorrLeadLag(data, 10, { nullDraws: 120, seed: 3 });
    const band = 2 / Math.sqrt(data.length - 1);
    expect(result.nullDraws).toBe(120);
    for (const [i, j] of [[0, 1], [0, 2], [1, 2]] as const) {
      expect(result.nullThreshold[i]![j]).toBeGreaterThan(band);
      expect(result.nullThreshold[i]![j]).toBe(result.nullThreshold[j]![i]);
    }
  });

  it("is deterministic for a seed and falls back to the white-noise band with no draws", () => {
    const a = xcorrLeadLag(data, 10, { nullDraws: 60, seed: 9 });
    const b = xcorrLeadLag(data, 10, { nullDraws: 60, seed: 9 });
    expect(a.nullThreshold).toEqual(b.nullThreshold);
    const none = xcorrLeadLag(data, 10, { nullDraws: 0 });
    expect(none.nullDraws).toBe(0);
    expect(none.nullThreshold[0]![1]).toBeCloseTo(2 / Math.sqrt(data.length - 1), 6);
  });

  it("keeps a real lead above its threshold while unrelated pairs are marked weak", () => {
    const real = xcorrLeadLag(delayed(800), 6, { nullDraws: 100, seed: 1 });
    const weak = weakPairs(real.peakCorr, real.nullThreshold);
    expect(weak[0]![1]).toBe(false);
    const noise = xcorrLeadLag(independent(800, 3, 21), 6, { nullDraws: 100, seed: 1 });
    const weakNoise = weakPairs(noise.peakCorr, noise.nullThreshold);
    const flagged = [weakNoise[0]![1], weakNoise[0]![2], weakNoise[1]![2]].filter(Boolean).length;
    expect(flagged).toBeGreaterThanOrEqual(2);
  });

  it("hides a weak pair like Raydium CLMM vs ZeroFi at rho -0.07 when its threshold is higher", () => {
    const peak = [[1, -0.07], [-0.07, 1]];
    expect(weakPairs(peak, 0.05)[0]![1]).toBe(false);
    expect(weakPairs(peak, [[0, 0.09], [0.09, 0]])[0]![1]).toBe(true);
  });

  it("reports the range of pair thresholds", () => {
    expect(thresholdRange([[0, 0.1, 0.2], [0.1, 0, 0.15], [0.2, 0.15, 0]])).toEqual({ min: 0.1, max: 0.2 });
    expect(thresholdRange([[0]])).toBeNull();
  });
});

describe("opposite-direction correlation is not following", () => {
  it("flags negative correlations that pass the threshold as inverse, never positive or weak ones", () => {
    const peak = [
      [1, -0.3, 0.3, -0.02],
      [-0.3, 1, 0.1, 0.1],
      [0.3, 0.1, 1, 0.1],
      [-0.02, 0.1, 0.1, 1],
    ];
    const weak = weakPairs(peak, 0.08);
    const inverse = inversePairs(peak, weak);
    expect(inverse[0]![1]).toBe(true);
    expect(inverse[0]![2]).toBe(false);
    expect(weak[0]![3]).toBe(true);
    expect(inverse[0]![3]).toBe(false);
    expect(inverse[0]![0]).toBe(false);
  });
});

describe("missing candles versus confirmed zero-volume candles", () => {
  const rec = (ts: number, volume: number) => ({ ts, close: 10, volume });

  it("builds an observed mask that separates a zero-volume record from no record", () => {
    const full = Array.from({ length: 8 }, (_, i) => rec(i * 60, 1));
    const gappy = Array.from({ length: 8 }, (_, i) => rec(i * 60, i === 3 ? 0 : 1)).filter((row) => row.ts !== 5 * 60);
    const panel = buildPanel([full, gappy], 60, 0);
    const col = panel.keep.indexOf(1);
    const byTs = new Map(panel.ts.map((t, k) => [t, k]));
    const zero = byTs.get(3 * 60)!;
    const gap = byTs.get(5 * 60)!;
    expect(panel.traded[zero]![col]).toBe(false);
    expect(panel.observed[zero]![col]).toBe(true);
    expect(panel.traded[gap]![col]).toBe(false);
    expect(panel.observed[gap]![col]).toBe(false);
  });

  it("splits the stale share into zero-volume and missing parts that add up", () => {
    const traded = [[true, false], [true, false], [true, false], [true, true]];
    const observed = [[true, true], [true, false], [true, true], [true, true]];
    const shares = barShares(traded, observed);
    expect(shares.traded).toBeCloseTo(5 / 8, 10);
    expect(shares.zeroVolume).toBeCloseTo(2 / 8, 10);
    expect(shares.missing).toBeCloseTo(1 / 8, 10);
    expect(shares.traded + shares.zeroVolume + shares.missing).toBeCloseTo(1, 10);
    expect(staleShare(traded, observed)).toBeCloseTo(3 / 8, 10);
    // Without an observed mask every untraded bar counts as confirmed zero-volume.
    expect(barShares(traded).missing).toBe(0);
  });

  it("replay says missing_data, not no_trade, when the window has gaps and no trade", () => {
    const T = 30;
    const logP = Array.from({ length: T }, (_, t) => [t >= 15 ? 0.01 : 0, 0, 0]);
    const traded = Array.from({ length: T }, (_, t) => [t === 15, false, false]);
    const observed = Array.from({ length: T }, (_, t) => [true, true, t < 12 || t > 20]);
    const [event] = whoMovedFirst(logP, 1, 4, traded, observed);
    expect(event!.states[0]).toBe("crossed");
    expect(event!.states[1]).toBe("no_trade");
    expect(event!.states[2]).toBe("missing_data");
    expect(venueStateAt(0, null, "missing_data", 0)).toBe("missing_data");
  });
});

describe("VECM lag comparison on a common sample", () => {
  const data = delayed(900, 4);

  it("fits every candidate on the rows the longest lag has", () => {
    const selection = selectLag(data, 60)!;
    expect(selection.candidates.length).toBeGreaterThan(1);
    const pMax = Math.max(...selection.candidates.map((c) => c.p));
    expect(selection.commonRows).toBe(data.length - 1 - pMax);
    for (const candidate of selection.candidates) {
      const fit = vecmFit(data, candidate.p, pMax);
      expect(fit.rows).toBe(selection.commonRows);
      expect(candidate.aic).toBeCloseTo(aicOf(fit.omega, candidate.p, 3, fit.rows), 10);
    }
    const best = selection.candidates.reduce((a, b) => (b.aic < a.aic ? b : a));
    expect(selection.p).toBe(best.p);
  });

  it("differs from the old own-sample comparison, which favoured whichever lag dropped fewest rows", () => {
    const small = vecmFit(data, 1);
    const large = vecmFit(data, 8);
    expect(small.rows).toBeGreaterThan(large.rows);
    expect(vecmFit(data, 1, 8).rows).toBe(large.rows);
  });

  it("refuses a start index before the lag has history", () => {
    expect(() => vecmFit(data, 4, 2)).toThrow();
  });
});

describe("final-polish wording", () => {
  const venue = (partial: Partial<VenueResult> & { address: string; shortLabel: string }): VenueResult => ({
    dex: "d", dexLabel: partial.shortLabel, name: "X / Y", label: partial.shortLabel, liquidityUsd: 1, volume24hUsd: 1, activity: 1,
    isLo: 0.1, isHi: 0.3, isMid: 0.2, isMidRaw: 0.2, ggCs: 0.2, leadScore: 0, meanAbsSpreadBps: 1, rank: 1, ...partial,
  });
  const venues = [
    venue({ address: "a", shortLabel: "Raydium CLMM", rank: 1, isMid: 0.34, isLo: 0.27, isHi: 0.52, liquidityUsd: 40_000 }),
    venue({ address: "b", shortLabel: "PumpSwap", rank: 2, isMid: 0.2, isLo: 0.1, isHi: 0.3, liquidityUsd: 17_520_000 }),
    venue({ address: "c", shortLabel: "Orca", rank: 3, isMid: 0.1, liquidityUsd: 90_000 }),
  ];

  it("says what the liquidity multiple compares and never calls it a rank prediction", () => {
    const insight = buildInsight({ venues, status: "contested", symbol: "PUMP" })!;
    const text = liquidityComparisonText(insight);
    expect(text).toBe("PumpSwap has 438× the liquidity of Raydium CLMM, the highest-ranked price-discovery pool.");
    expect(text).not.toMatch(/deepest pool is .* the #1/);
  });

  it("reports rank agreement as matching ranks, not as a prediction", () => {
    expect(rankAgreementText({ same: 0, total: 5 })).toBe("0 of 5 pools have matching liquidity and information-share ranks.");
    expect(rankAgreementText({ same: 1, total: 5 })).toBe("1 of 5 pools have matching liquidity and information-share ranks.");
    expect(rankAgreementText({ same: 0, total: 5 })).not.toMatch(/as liquidity predicts/);
  });
});

describe("leadership over time", () => {
  const stability = (leaders: number[]): SubsampleStability => ({
    blocks: 3, barsPerBlock: 100, identified: leaders.length, mids: [[0.5, 0.3, 0.2], [0.3, 0.4, 0.3]], spread: [{ min: 0.2, max: 0.5, sd: 0.1 }, { min: 0.3, max: 0.4, sd: 0.05 }], leaders,
  });
  const labels = ["Orca", "Raydium CLMM"];

  it("summarises a consistent or changing highest midpoint without claiming a winner", () => {
    expect(leadershipSummary(stability([0, 0, 0]), labels)).toBe("Orca has the highest midpoint in all 3 sub-windows.");
    const changing = leadershipSummary(stability([0, 1, 1]), labels)!;
    expect(changing).toContain("changes between sub-windows");
    expect(changing).toContain("Raydium CLMM in 2");
    expect(leadershipSummary(stability([0]), labels)).toBeNull();
    expect(leadershipSummary(undefined, labels)).toBeNull();
  });

  it("records which block each estimate came from and the block time spans", () => {
    const ts = Array.from({ length: 900 }, (_, i) => 1_000_000 + i * 60);
    const result = subsampleStability(delayed(900, 2), 60, 3, ts);
    expect(result.spans).toHaveLength(3);
    expect(result.spans![0]).toEqual({ start: 1_000_000, end: 1_000_000 + 300 * 60 });
    expect(result.blockIndexes!.length).toBe(result.identified);
    expect(blockLabels(3, 7200)).toEqual(["First 2h", "Middle 2h", "Last 2h"]);
  });
});

describe("shared quota", () => {
  it("is inactive without store variables and fails open to the local limiter on errors", async () => {
    expect(sharedStoreFromEnv({})).toBeNull();
    const limiter = new SharedRateLimiter("t", 2, 60_000, { env: {} });
    expect((await limiter.check("k", 0)).ok).toBe(true);
    expect((await limiter.check("k", 1)).ok).toBe(true);
    expect((await limiter.check("k", 2)).ok).toBe(false);

    const broken = new SharedRateLimiter("t", 1, 60_000, {
      env: { KV_REST_API_URL: "https://example.invalid", KV_REST_API_TOKEN: "x" },
      fetchImpl: (async () => {
        throw new Error("down");
      }) as typeof fetch,
    });
    const first = await broken.check("k", 0);
    expect(first.ok).toBe(true);
    expect(first.shared).toBe(false);
  });

  it("counts in the shared store when one is configured and hashes the client key", async () => {
    const seen: string[] = [];
    let count = 0;
    const limiter = new SharedRateLimiter("t", 2, 60_000, {
      env: { UPSTASH_REDIS_REST_URL: "https://store.example/", UPSTASH_REDIS_REST_TOKEN: "secret" },
      fetchImpl: (async (_url: string, init: RequestInit) => {
        seen.push(String(init.body));
        count += 1;
        return new Response(JSON.stringify([{ result: count }, { result: 1 }]), { status: 200 });
      }) as unknown as typeof fetch,
    });
    expect((await limiter.check("203.0.113.9", 1000)).ok).toBe(true);
    expect((await limiter.check("203.0.113.9", 2000)).ok).toBe(true);
    const third = await limiter.check("203.0.113.9", 3000);
    expect(third.ok).toBe(false);
    expect(third.shared).toBe(true);
    expect(third.retryAfter).toBe(57);
    expect(seen.join(" ")).not.toContain("203.0.113.9");
  });
});

describe("demo snapshot validation", () => {
  it("accepts a full map response and rejects gated or partial files", () => {
    expect(isDemoSnapshot(null)).toBe(false);
    expect(isDemoSnapshot({ version: 1, capturedAt: 1, map: { gated: true } })).toBe(false);
    const map = { schemaVersion: SCHEMA_VERSION, gated: false, meta: {}, series: {}, pairwise: {}, events: [], venues: [{}] } as unknown as MapResponse;
    expect(isDemoSnapshot({ version: 1, capturedAt: 1, map, challenge: null })).toBe(true);
    expect(isDemoSnapshot({ version: 2, capturedAt: 1, map })).toBe(false);
  });
});

describe("challenge rerun", () => {
  it("exposes a minimum age so a rerun cannot hammer the quota", () => {
    expect(FRESH_MIN_AGE_MS).toBeGreaterThanOrEqual(30_000);
    expect(typeof runChallenge).toBe("function");
  });
});

describe("committed demo snapshot", () => {
  it("is a renderable real run with a capture time, a challenge, and no secret", async () => {
    const { readFileSync } = await import("node:fs");
    const raw = readFileSync("public/demo/snapshot.json", "utf8");
    const parsed: unknown = JSON.parse(raw);
    expect(isDemoSnapshot(parsed)).toBe(true);
    const snap = parsed as import("./snapshot").DemoSnapshot;
    expect(snap.capturedAt).toBeGreaterThan(Date.UTC(2026, 0, 1));
    expect(snap.challenge?.levels.length).toBe(3);
    expect(snap.map.meta?.resolution.source).toBe("coingecko");
    expect(raw).not.toMatch(/CG-[A-Za-z0-9]{20,}|x-cg-pro-api-key|api[_-]?key/i);
  });
});
