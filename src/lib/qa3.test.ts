import { describe, expect, it } from "vitest";

import { buildShareCard, CARD_MAX_ROWS, cardShare, formatCardTime, isShareCard, type ShareCard } from "./card";
import { cardQuery, readCardQuery } from "./card-sign";
import { challengeWindowNote } from "./format";
import { stepAt } from "./replay";
import { placeTip, TIP_MARGIN } from "./tip";
import { activityTip, boundsTip, heatmapTip, isMidTip } from "./tooltips";
import type { MapResponse, VenueResult } from "./types";

function venue(rank: number, isMid: number): VenueResult {
  return { rank, isMid, isLo: isMid - 0.05, isHi: isMid + 0.05, shortLabel: `Pool ${rank}` } as VenueResult;
}

function mapOf(shares: number[]): MapResponse {
  return {
    gated: false,
    status: "contested",
    token: { symbol: "SOL" },
    venues: shares.map((share, index) => venue(index + 1, share)),
    meta: {
      window: "6h",
      nObs: 1440,
      nPerms: 120,
      resolution: { label: "15s (CoinGecko Analyst)" },
      coverage: { actualEnd: 1_796_400_000 },
    },
  } as unknown as MapResponse;
}

describe("share card", () => {
  it("lists every pool when there are few, with shares that sum to 100%", () => {
    const shares = [0.4, 0.25, 0.15, 0.1, 0.1];
    const card = buildShareCard(mapOf(shares), "SOL");
    expect(card.rows).toHaveLength(5);
    expect(card.more).toBeNull();
    expect(card.rows.reduce((sum, row) => sum + row.share, 0)).toBeCloseTo(1, 9);
  });

  it("folds the pools beyond the row limit into '+N more' so the total still reaches 100%", () => {
    const shares = [0.3, 0.2, 0.15, 0.1, 0.1, 0.05, 0.05, 0.05];
    const card = buildShareCard(mapOf(shares), "SOL");
    expect(card.rows).toHaveLength(CARD_MAX_ROWS - 1);
    expect(card.more?.count).toBe(shares.length - (CARD_MAX_ROWS - 1));
    expect(card.rows.reduce((sum, row) => sum + row.share, 0) + card.more!.share).toBeCloseTo(1, 9);
  });

  it("uses one time format with WAT first and UTC alongside", () => {
    // 2026-12-04 21:12:00 UTC = 22:12 WAT
    const ts = Date.UTC(2026, 11, 4, 21, 12, 0) / 1000;
    expect(formatCardTime(ts)).toBe("12-04 22:12 WAT (21:12 UTC)");
    expect(buildShareCard(mapOf([0.6, 0.4]), "SOL").params).toContain("to 12-04 ");
    expect(cardShare(0.8394)).toBe("83.9%");
  });

  it("is signed: the PNG route only draws cards this server made", () => {
    const card = buildShareCard(mapOf([0.6, 0.4]), "SOL");
    const env = { COINGECKO_API_KEY: "test-key-not-real" };
    const params = new URLSearchParams(cardQuery(card, env));
    expect(readCardQuery(params.get("card"), params.get("sig"), env)).toEqual(card);
    // another server (different secret) refuses it
    expect(readCardQuery(params.get("card"), params.get("sig"), { COINGECKO_API_KEY: "other" })).toBeNull();
    // a changed number invalidates the signature
    const forged: ShareCard = { ...card, rows: card.rows.map((row, i) => (i === 0 ? { ...row, share: 0.99 } : row)) };
    const forgedPayload = Buffer.from(JSON.stringify(forged)).toString("base64url");
    expect(readCardQuery(forgedPayload, params.get("sig"), env)).toBeNull();
    expect(readCardQuery(null, null, env)).toBeNull();
    expect(readCardQuery("x".repeat(5000), "y", env)).toBeNull();
    expect(isShareCard({ v: 1 })).toBe(false);
  });
});

describe("tooltips", () => {
  const v = { shortLabel: "Orca", isMid: 0.513, isLo: 0.401, isHi: 0.624, activity: 0.874 } as VenueResult;
  it("states the value in plain words", () => {
    expect(isMidTip(v)).toContain("Information share midpoint: 51.3% (bounds 40.1%–62.4%)");
    expect(boundsTip(v)).toContain("40.1%–62.4%");
    expect(activityTip(v)).toContain("87.4%");
  });
  it("heatmap cells lead with lag, score and correlation", () => {
    const text = heatmapTip({ row: "Orca", col: "Raydium", kind: "lead", lag: 0, score: -0.01, corr: 0.3 });
    expect(text).toContain("Lag 0s, score −0.01, correlation 0.30.");
    expect(heatmapTip({ row: "A", col: "B", kind: "inverse", lag: 1, score: 0.1, corr: -0.4 })).toContain("opposite directions");
    expect(heatmapTip({ row: "A", col: "B", kind: "weak", lag: 1, score: 0.1, corr: 0.05, limit: 0.123 })).toContain("0.123");
  });
  it("keeps the popover on screen at 390px, wherever the anchor is", () => {
    const viewport = { width: 390, height: 800 };
    const pop = { width: 288, height: 90 };
    for (const [left, right] of [[0, 40], [175, 215], [350, 390]]) {
      const placed = placeTip({ left, right, top: 400, bottom: 430 }, pop, viewport);
      expect(placed.left).toBeGreaterThanOrEqual(TIP_MARGIN);
      expect(placed.left + placed.width).toBeLessThanOrEqual(viewport.width - TIP_MARGIN + 0.001);
    }
    // no room above: goes below
    const near = placeTip({ left: 100, right: 140, top: 20, bottom: 50 }, pop, viewport);
    expect(near.top).toBeGreaterThanOrEqual(50);
    // very narrow screens shrink the popover rather than overflow
    expect(placeTip({ left: 0, right: 10, top: 300, bottom: 320 }, pop, { width: 280, height: 600 }).width).toBeLessThanOrEqual(264);
  });
});

describe("challenge window note", () => {
  it("is shown for 6H and 24H and not for 1H", () => {
    expect(challengeWindowNote("1h")).toBeNull();
    expect(challengeWindowNote("6h")).toContain("always uses the latest finished hour");
    expect(challengeWindowNote("24h")).toContain("24H");
  });
});

describe("replay clock", () => {
  it("advances each step exactly once per STEP_MS, whatever the callback timing", () => {
    const seen: number[] = [];
    // callbacks arriving early, late, or twice in the same tick still map to one step per 650ms
    for (const t of [0, 40, 640, 650, 655, 1299, 1300, 1950, 2000]) seen.push(stepAt(0, t, 650, 10));
    expect(seen).toEqual([0, 0, 0, 1, 1, 1, 2, 3, 3]);
    expect(stepAt(4, 100_000, 650, 8)).toBe(8);
    expect(stepAt(2, -5, 650, 8)).toBe(2);
  });
});
