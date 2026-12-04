import { describe, expect, it } from "vitest";

import { shortBlockLabels } from "./diagnostics";
import { formatGatedCoverage } from "./format";
import { poolDisplayNames } from "./pool-labels";
import { isCurrentSchema, SCHEMA_VERSION } from "./schema";
import { isDemoSnapshot } from "./snapshot";
import { uniqueLabels } from "./map";

describe("pool display names are unique across the whole token", () => {
  const meteoraA = { address: "5rCf1DM8LjKTw4YqhnoLcngyZYeNnQqztScTogYHAS6", dexLabel: "Meteora", name: "SOL / USDC" };
  const meteoraB = { address: "BGm1tav58oGcsQJehL9WXBFXF7D27vZsKefj4xJKD5Y", dexLabel: "Meteora", name: "SOL / USDC" };
  const orca = { address: "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE", dexLabel: "Orca", name: "SOL / USDC" };

  it("adds an address suffix to pools that would read the same, and only to those", () => {
    const names = poolDisplayNames([orca, meteoraA, meteoraB]);
    expect(names.get(orca.address)).toBe("Orca · SOL / USDC");
    expect(names.get(meteoraA.address)).toBe("Meteora · SOL / USDC (5rCf…)");
    expect(names.get(meteoraB.address)).toBe("Meteora · SOL / USDC (BGm1…)");
    expect(new Set(names.values()).size).toBe(3);
  });

  it("widens the suffix when two addresses share a prefix, and never repeats a name", () => {
    const a = { address: "ABCDxxxx1111", dexLabel: "Orca", name: "X / Y" };
    const b = { address: "ABCDxxxx2222", dexLabel: "Orca", name: "X / Y" };
    const c = { address: "ABCDxxxx3333", dexLabel: "Orca", name: "X / Y" };
    const names = [...poolDisplayNames([a, b, c]).values()];
    expect(new Set(names).size).toBe(3);
  });

  it("leaves distinct pairs on one DEX alone", () => {
    const names = poolDisplayNames([
      { address: "a1", dexLabel: "Meteora", name: "SOL / USDC" },
      { address: "a2", dexLabel: "Meteora", name: "SOL / USDT" },
    ]);
    expect([...names.values()]).toEqual(["Meteora · SOL / USDC", "Meteora · SOL / USDT"]);
  });

  it("labels an analysed pool apart from an omitted pool of the same DEX", () => {
    const universe = [{ dex: "meteora" }, { dex: "meteora" }, { dex: "orca" }];
    const kept = [
      { dex: "orca", address: "Czfq3xZZ", quoteSymbol: "USDC" },
      { dex: "meteora", address: "5rCf1DM8", quoteSymbol: "USDC" },
    ];
    expect(uniqueLabels(kept)).toEqual(["Orca", "Meteora"]);
    expect(uniqueLabels(kept, universe)).toEqual(["Orca", "Meteora USDC · 5rCf"]);
  });
});

describe("payload schema", () => {
  it("accepts only the current version", () => {
    expect(isCurrentSchema({ schemaVersion: SCHEMA_VERSION })).toBe(true);
    expect(isCurrentSchema({ schemaVersion: SCHEMA_VERSION - 1 })).toBe(false);
    expect(isCurrentSchema({})).toBe(false);
    expect(isCurrentSchema(null)).toBe(false);
  });

  it("refuses an old-format snapshot", () => {
    const map = { gated: false, meta: {}, series: {}, pairwise: {}, events: [], venues: [{}] };
    expect(isDemoSnapshot({ version: 1, capturedAt: 1, map: { ...map, schemaVersion: SCHEMA_VERSION }, challenge: null })).toBe(true);
    expect(isDemoSnapshot({ version: 1, capturedAt: 1, map, challenge: null })).toBe(false);
    expect(isDemoSnapshot({ version: 1, capturedAt: 1, map: { ...map, schemaVersion: 2 }, challenge: null })).toBe(false);
    expect(
      isDemoSnapshot({ version: 1, capturedAt: 1, map: { ...map, schemaVersion: SCHEMA_VERSION }, challenge: { schemaVersion: 2 } }),
    ).toBe(false);
  });
});

describe("narrow-screen axis labels", () => {
  it("gives compact tick labels that are short enough for 390px", () => {
    expect(shortBlockLabels(3, 7200)).toEqual(["0–2h", "2–4h", "4–6h"]);
    expect(shortBlockLabels(3, 1200)).toEqual(["0–20m", "20–40m", "40–60m"]);
    expect(Math.max(...shortBlockLabels(3, 28800).map((label) => label.length))).toBeLessThanOrEqual(8);
  });
});

describe("gated coverage line", () => {
  const full = { actualStart: 1796392875, actualEnd: 1796414475, bars: 1440, expectedBars: 1440, fraction: 1 };
  it("explains that bars arrived but too few pools traded on overlapping bars", () => {
    const text = formatGatedCoverage(full, "inactive");
    expect(text).toContain("1,440 of 1,440 bars");
    expect(text).toContain("too few pools traded on overlapping bars");
    expect(text).not.toContain("(100%)");
  });
  it("keeps the no-candles wording for an empty window", () => {
    expect(formatGatedCoverage({ ...full, bars: 0, actualEnd: full.actualStart, fraction: 0 }, "inactive")).toContain("No usable candles");
  });
});

describe("the saved demo snapshot", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const snapshot = JSON.parse(require("node:fs").readFileSync("public/demo/snapshot.json", "utf8"));

  it("is current-schema and renderable", () => {
    expect(isDemoSnapshot(snapshot)).toBe(true);
    expect(snapshot.map.venues.every((v: { isLo: number; isMid: number; isHi: number }) => v.isLo <= v.isMid && v.isMid <= v.isHi)).toBe(true);
  });

  it("holds a challenge hour that tells the resolution story from real data", () => {
    const challenge = snapshot.challenge;
    expect(challenge.available).toBe(true);
    expect(challenge.pools.length).toBeGreaterThanOrEqual(3);
    const widths = challenge.levels.map((level: { ok: boolean; boundWidth: number }) => (level.ok ? level.boundWidth : NaN));
    expect(widths.every((w: number) => Number.isFinite(w))).toBe(true);
    // bounds widen as the bars get coarser, and the leading pool changes
    expect(widths[0]).toBeLessThan(widths[1]);
    expect(widths[1]).toBeLessThan(widths[2]);
    expect(challenge.comparison.leaderChanged).toBe(true);
  });
});
