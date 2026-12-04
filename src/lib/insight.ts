import { formatShare, formatUsd } from "./format";
import type { ModelCheck, VenueResult } from "./types";

export type Insight = {
  /** Short editorial headline. Never names a definitive leader when the race is contested. */
  headline: string;
  /** One or two plain-English sentences built only from the analysis numbers. */
  sentences: string[];
  leader: { label: string; mid: number; lo: number; hi: number };
  status: "leader" | "contested";
  /** Deepest pool by liquidity, and how many times deeper it is than the top-ranked pool (null when it is the top pool). */
  deepest: { label: string; liquidityUsd: number; multiple: number | null };
  /** Pools whose price-discovery rank equals their liquidity rank. */
  rankAgreement: { same: number; total: number };
  quality: { pass: boolean; failed: string[] };
};

/** Liquidity multiple worth calling out in the headline. */
export const NOTABLE_MULTIPLE = 2;

/** "PumpSwap has 438× the liquidity of Raydium CLMM, the highest-ranked price-discovery pool." */
export function liquidityComparisonText(insight: Insight): string {
  if (insight.deepest.multiple === null) {
    return `${insight.deepest.label} is both the deepest pool and the highest-ranked price-discovery pool.`;
  }
  return `${insight.deepest.label} has ${formatMultiple(insight.deepest.multiple)} the liquidity of ${insight.leader.label}, the highest-ranked price-discovery pool.`;
}

/** "0 of 5 pools have matching liquidity and information-share ranks." Exact rank agreement, not a predictive test. */
export function rankAgreementText(agreement: { same: number; total: number }): string {
  const verb = agreement.total === 1 ? "pool has" : "pools have";
  return `${agreement.same} of ${agreement.total} ${verb} matching liquidity and information-share ranks.`;
}

export function formatMultiple(value: number): string {
  if (!Number.isFinite(value)) return "—";
  if (value >= 10) return `${Math.round(value)}×`;
  return `${value.toFixed(1)}×`;
}

/**
 * Plain-English summary of one map. Compares the liquidity ranking with the
 * information-share ranking, and words the result according to `status`:
 * a contested race is described as "ranks first on the midpoint", never as a winner.
 */
export function buildInsight(args: {
  venues: VenueResult[];
  status: "leader" | "contested";
  symbol: string;
  checks?: ModelCheck[];
}): Insight | null {
  const ranked = args.venues.slice().sort((a, b) => a.rank - b.rank);
  const top = ranked[0];
  if (!top || ranked.length < 2) return null;
  const byLiquidity = args.venues.slice().sort((a, b) => b.liquidityUsd - a.liquidityUsd);
  const deepest = byLiquidity[0]!;
  const liquidityRank = new Map(byLiquidity.map((venue, index) => [venue.address, index + 1]));
  const same = ranked.filter((venue) => liquidityRank.get(venue.address) === venue.rank).length;

  const multiple =
    deepest.address !== top.address && top.liquidityUsd > 0 ? deepest.liquidityUsd / top.liquidityUsd : null;
  const contested = args.status === "contested";
  const failed = (args.checks ?? []).filter((check) => !check.pass).map((check) => check.label);

  let headline: string;
  const sentences: string[] = [];
  if (multiple !== null && multiple >= NOTABLE_MULTIPLE) {
    headline = contested
      ? "The deepest pool isn't ranked first, though the race is still open."
      : "The deepest pool isn't the leader.";
    sentences.push(
      `Despite having about ${formatMultiple(multiple)} less liquidity than ${deepest.shortLabel} (${formatUsd(top.liquidityUsd)} vs ${formatUsd(deepest.liquidityUsd)}), ${top.shortLabel} ranks ${contested ? "first on the estimated information-share midpoint" : "first in price discovery"}: ${formatShare(top.isMid)} vs ${formatShare(deepest.isMid)}.`,
    );
  } else if (multiple !== null) {
    headline = contested
      ? `${top.shortLabel} edges ahead on the midpoint, but the race is contested.`
      : `${top.shortLabel} leads price discovery.`;
    sentences.push(
      `${top.shortLabel} and the deepest pool, ${deepest.shortLabel}, have similar liquidity (${formatUsd(top.liquidityUsd)} vs ${formatUsd(deepest.liquidityUsd)}); ${top.shortLabel} has the higher midpoint, ${formatShare(top.isMid)} vs ${formatShare(deepest.isMid)}.`,
    );
  } else {
    headline = contested
      ? "The deepest pool ranks first, but the race is contested."
      : "The deepest pool also leads price discovery.";
    sentences.push(
      `${top.shortLabel} is both the deepest pool (${formatUsd(top.liquidityUsd)}) and first on the information-share midpoint at ${formatShare(top.isMid)}.`,
    );
  }

  if (contested) {
    const rivals = ranked.slice(1).filter((venue) => !(venue.isHi < top.isLo));
    const rival = rivals[0] ?? ranked[1]!;
    const others = rivals.length > 1 ? ` and ${rivals.length - 1} more` : "";
    sentences.push(
      `Its ordering bounds (${formatShare(top.isLo)}–${formatShare(top.isHi)}) overlap with ${rival.shortLabel} (${formatShare(rival.isLo)}–${formatShare(rival.isHi)})${others}, so no pool is a definitive leader.`,
    );
  } else {
    const nextHi = Math.max(...ranked.slice(1).map((venue) => venue.isHi));
    // Bounds and headline share are on one scale, so the headline sits inside its own bounds. If a caller ever hands in
    // a headline outside them, say nothing about the bounds rather than contradict the number shown.
    const consistent = top.isMid >= top.isLo - 1e-9 && top.isMid <= top.isHi + 1e-9;
    if (consistent) {
      sentences.push(
        `Its lowest share across every ordering (${formatShare(top.isLo)}) is above every other pool's highest (${formatShare(nextHi)}); all shares and bounds are normalized to sum to 100%.`,
      );
    }
  }

  return {
    headline,
    sentences,
    leader: { label: top.shortLabel, mid: top.isMid, lo: top.isLo, hi: top.isHi },
    status: args.status,
    deepest: { label: deepest.shortLabel, liquidityUsd: deepest.liquidityUsd, multiple },
    rankAgreement: { same, total: ranked.length },
    quality: { pass: failed.length === 0, failed },
  };
}
