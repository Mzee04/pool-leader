import { describe, expect, it } from "vitest";

import { exportFileName, mapToCsv } from "./export";
import { dedupeLabels, formatCoverage, formatTsWat } from "./format";
import { buildInsight } from "./insight";
import { snapshotBannerText } from "./snapshot";
import { normalizeBounds, discoveryStatus } from "./status";
import type { VenueResult } from "./types";
import { readFileSync } from "node:fs";
import { isDemoSnapshot, type DemoSnapshot } from "./snapshot";

describe("normalizeBounds", () => {
  // The QA case: Meteora's raw bounds [74.4%, 91.6%] against a headline normalised by a raw-midpoint sum of ~1.145.
  const lo = [0.002, 0.036, 0.0, 0.744, 0.0];
  const hi = [0.162, 0.218, 0.085, 0.916, 0.128];

  it("puts the headline inside its bounds for every pool and sums the shares to 1", () => {
    const n = normalizeBounds(lo, hi);
    expect(n.scale).toBeCloseTo(1.145, 2);
    for (let i = 0; i < lo.length; i++) {
      expect(n.lo[i]).toBeLessThanOrEqual(n.mid[i]!);
      expect(n.mid[i]).toBeLessThanOrEqual(n.hi[i]!);
    }
    expect(n.mid.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 10);
    // Raw bounds put the leader's midpoint (83%) inside; the old mix of raw bounds and a 72.5% headline did not.
    expect(0.83 / n.scale).toBeCloseTo(n.mid[3]!, 10);
    expect(n.mid[3]).toBeGreaterThanOrEqual(n.lo[3]!);
  });

  it("does not change who leads or whether the race is contested", () => {
    const n = normalizeBounds(lo, hi);
    const order = [3, 1, 0, 4, 2];
    expect(discoveryStatus(n.lo, n.hi, order)).toBe(discoveryStatus(lo, hi, order));
    const tight = normalizeBounds([0.5, 0.1], [0.6, 0.2]);
    expect(discoveryStatus(tight.lo, tight.hi, [0, 1])).toBe("leader");
    const overlap = normalizeBounds([0.3, 0.2], [0.6, 0.5]);
    expect(discoveryStatus(overlap.lo, overlap.hi, [0, 1])).toBe("contested");
  });

  it("returns zeros when there is nothing to normalise", () => {
    expect(normalizeBounds([0, 0], [0, 0])).toEqual({ lo: [0, 0], hi: [0, 0], mid: [0, 0], scale: 0 });
  });
});

describe("summary sentence never contradicts the headline", () => {
  const venue = (partial: Partial<VenueResult> & { address: string; shortLabel: string }): VenueResult => ({
    dex: "d", dexLabel: partial.shortLabel, name: "SOL / USDC", label: partial.shortLabel, liquidityUsd: 1_000_000, volume24hUsd: 1,
    activity: 1, isLo: 0.1, isHi: 0.3, isMid: 0.2, isMidRaw: 0.2, ggCs: 0.2, leadScore: 0, meanAbsSpreadBps: 1, rank: 1, ...partial,
  });

  it("states the lowest-share claim only when the headline sits inside its bounds", () => {
    const n = normalizeBounds([0.744, 0.036, 0.0], [0.916, 0.218, 0.085]);
    const good = [
      venue({ address: "a", shortLabel: "Meteora", rank: 1, isMid: n.mid[0]!, isLo: n.lo[0]!, isHi: n.hi[0]!, liquidityUsd: 2_000_000 }),
      venue({ address: "b", shortLabel: "Raydium", rank: 2, isMid: n.mid[1]!, isLo: n.lo[1]!, isHi: n.hi[1]!, liquidityUsd: 9_000_000 }),
      venue({ address: "c", shortLabel: "Orca", rank: 3, isMid: n.mid[2]!, isLo: n.lo[2]!, isHi: n.hi[2]!, liquidityUsd: 1_000_000 }),
    ];
    const text = buildInsight({ venues: good, status: "leader", symbol: "SOL" })!.sentences.join(" ");
    expect(text).toContain("lowest share across every ordering");
    expect(good[0]!.isMid).toBeGreaterThanOrEqual(good[0]!.isLo);

    // The old, inconsistent shape (headline 72.5% below its own 74.4% lower bound) must not produce the claim.
    const bad = [{ ...good[0]!, isMid: 0.725, isLo: 0.744, isHi: 0.916 }, good[1]!, good[2]!];
    const badText = buildInsight({ venues: bad, status: "leader", symbol: "SOL" })!.sentences.join(" ");
    expect(badText).not.toContain("lowest share across every ordering");
  });
});

describe("saved SOL snapshot is self-consistent", () => {
  it("has every headline share inside its bounds and no duplicate excluded pool in the challenge", () => {
    const raw = JSON.parse(readFileSync("public/demo/snapshot.json", "utf8")) as unknown;
    expect(isDemoSnapshot(raw)).toBe(true);
    const snap = raw as DemoSnapshot;
    for (const venue of snap.map.venues) {
      expect(venue.isLo).toBeLessThanOrEqual(venue.isMid + 1e-12);
      expect(venue.isMid).toBeLessThanOrEqual(venue.isHi + 1e-12);
    }
    for (const level of snap.challenge?.levels ?? []) {
      for (const venue of level.venues ?? []) {
        expect(venue.isLo).toBeLessThanOrEqual(venue.isMid + 1e-12);
        expect(venue.isMid).toBeLessThanOrEqual(venue.isHi + 1e-12);
      }
    }
  });
});

describe("export keeps the raw bounds", () => {
  it("adds raw bound columns", () => {
    const csv = mapToCsv({
      token: { mint: "m", symbol: "S", name: "S", curated: true },
      window: "6h", status: "leader", pools: [], venues: [
        { dex: "d", dexLabel: "D", name: "n", label: "l", shortLabel: "D", address: "a", liquidityUsd: 1, volume24hUsd: 1, activity: 1,
          isLo: 0.5, isHi: 0.8, isMid: 0.65, isMidRaw: 0.745, isLoRaw: 0.57, isHiRaw: 0.92, ggCs: 0, leadScore: 0, meanAbsSpreadBps: 0, rank: 1 },
      ],
    } as never);
    const lines = csv.split("\n");
    expect(lines.find((line) => line.includes("is_lo_raw"))).toContain("is_lo_raw,is_hi_raw");
    expect(lines.find((line) => line.startsWith("1,D,"))).toContain("0.57");
    expect(typeof exportFileName).toBe("function");
  });
});

describe("wording and layout fixes", () => {
  it("never suggests a window without knowing it works", async () => {
    const source = readFileSync("src/lib/map.ts", "utf8");
    expect(source).not.toMatch(/Try 24H/i);
    expect(source).toContain("too quiet right now");
  });

  it("words an empty analysis window clearly instead of a zero-width range", () => {
    const text = formatCoverage({ actualStart: 1796392965, actualEnd: 1796392965, bars: 0, expectedBars: 1440, fraction: 0 });
    expect(text).toBe("No usable candles came back for this window (0 of 1,440 expected bars)");
    expect(text).not.toContain("→");
    expect(formatCoverage({ actualStart: 0, actualEnd: 3600, bars: 60, expectedBars: 60, fraction: 1 })).toContain("60/60 bars (100%)");
  });

  it("heatmap explainer no longer claims one-minute candles", () => {
    const source = readFileSync("src/components/Heatmap.tsx", "utf8");
    expect(source).not.toContain("one-minute candles");
    expect(source).toContain("-second ");
  });

  it("dedupes repeated excluded pools, counting the repeats", () => {
    expect(dedupeLabels(["Meteora · SOL / USDC", "Orca · SOL / USDC", "Meteora · SOL / USDC"])).toEqual([
      "Meteora · SOL / USDC (×2)",
      "Orca · SOL / USDC",
    ]);
    expect(dedupeLabels([])).toEqual([]);
  });

  it("anchors the last leadership label so it cannot be clipped at the right edge", () => {
    const source = readFileSync("src/components/LeadershipOverTime.tsx", "utf8");
    expect(source).toContain('"end"');
  });

  it("formats WAT as UTC+1", () => {
    expect(formatTsWat(Date.UTC(2026, 11, 4, 19, 52, 10) / 1000)).toBe("12-04 20:52:10 WAT");
  });
});

describe("snapshot banner", () => {
  const base = { capturedWat: "12-04 20:52:10 WAT", capturedUtc: "12-04 19:52:10 UTC", age: "12m ago" };

  it("says plainly that SOL 6H is shown instead of the requested RAY 1H", () => {
    const text = snapshotBannerText({ ...base, requested: { symbol: "RAY", window: "1h" }, shown: { symbol: "SOL", window: "6h" } });
    expect(text).toContain("You asked for RAY (1H)");
    expect(text).toContain("showing SOL (6H) instead, not RAY (1H)");
    expect(text).toContain("12-04 20:52:10 WAT (12-04 19:52:10 UTC, 12m ago)");
    expect(text).toContain("Nothing below is current");
  });

  it("says same pair when the request matches the snapshot", () => {
    const text = snapshotBannerText({ ...base, requested: { symbol: "SOL", window: "6h" }, shown: { symbol: "SOL", window: "6h" } });
    expect(text).toContain("saved run of the same pair");
    expect(text).not.toContain("instead");
  });
});
