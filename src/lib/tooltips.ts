import { formatLag, formatShare, formatSigned, formatUsd } from "./format";
import type { VenueResult } from "./types";

/** Plain-words detail for the scoreboard cells. Each one states the value it sits on. */
export function isMidTip(venue: Pick<VenueResult, "shortLabel" | "isMid" | "isLo" | "isHi">): string {
  return `Information share midpoint: ${formatShare(venue.isMid)} (bounds ${formatShare(venue.isLo)}–${formatShare(venue.isHi)}). How much of the price discovery is credited to ${venue.shortLabel}; the pools' shares add up to 100%.`;
}

export function boundsTip(venue: Pick<VenueResult, "shortLabel" | "isLo" | "isHi">): string {
  return `Ordering bounds: ${formatShare(venue.isLo)}–${formatShare(venue.isHi)}. The lowest and highest share ${venue.shortLabel} gets across every ordering of the pools. Narrow means the ranking does not depend on the ordering. This is not a confidence interval.`;
}

export function ggTip(venue: Pick<VenueResult, "shortLabel" | "ggCs">, reliable: boolean): string {
  return `Gonzalo–Granger weight: ${formatSigned(venue.ggCs, 2).replace("+", "")} for ${venue.shortLabel}. A second view of who drives the common price.${reliable ? "" : " Unreliable in this window (a negative share or weak error correction), so the ranking ignores it."}`;
}

export function leadTip(venue: Pick<VenueResult, "shortLabel" | "leadScore">): string {
  return `Lead score: ${formatSigned(venue.leadScore, 2)}. Positive means ${venue.shortLabel} tends to move before the other pools, negative means after.`;
}

export function activityTip(venue: Pick<VenueResult, "shortLabel" | "activity">): string {
  return `Activity: ${formatShare(venue.activity)} of the bars had traded volume for ${venue.shortLabel}; the rest were idle or missing and carry the previous price.`;
}

export function liquidityTip(venue: Pick<VenueResult, "shortLabel" | "liquidityUsd">): string {
  return `Liquidity: ${formatUsd(venue.liquidityUsd)} reported for ${venue.shortLabel}. A deeper pool is not necessarily the one that discovers the price.`;
}

export function spreadTip(venue: Pick<VenueResult, "shortLabel" | "meanAbsSpreadBps">, isReference: boolean): string {
  return isReference
    ? `${venue.shortLabel} is the reference pool (the deepest one); the other pools' price gaps are measured against it.`
    : `Mean absolute price gap between ${venue.shortLabel} and the reference pool: ${venue.meanAbsSpreadBps.toFixed(1)} basis points.`;
}

/** Heatmap cell: "Lag 0s, score −0.01, correlation 0.30" first, then what it means. */
export function heatmapTip(args: {
  row: string;
  col: string;
  kind: "self" | "weak" | "inverse" | "lead";
  lag: number;
  score: number;
  corr?: number;
  limit?: number;
}): string {
  const { row, col, kind, lag, score, corr, limit } = args;
  if (kind === "self") return `${row} against itself.`;
  const corrText = corr === undefined ? "" : `, correlation ${corr.toFixed(2)}`;
  const head = `${row} vs ${col}. Lag ${formatLag(lag)}, score ${formatSigned(score, 2)}${corrText}.`;
  if (kind === "weak")
    return `${head} Too weak to report a lead${limit === undefined ? "" : ` (this pair needs |ρ| ≥ ${limit.toFixed(3)})`}; the lag is not trustworthy.`;
  if (kind === "inverse")
    return `${head} The two moved in opposite directions: a bounce or reversal, not one following the other, so no lead is read from it.`;
  return `${head} Same-direction following: ${lag > 0 ? `${row} moved first` : lag < 0 ? `${col} moved first` : "both moved in the same bar"}.`;
}
