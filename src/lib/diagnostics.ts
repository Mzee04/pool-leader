import { ADF_CRITICAL_1PCT, discover, minObsFor } from "./econometrics";
import type { IdentificationSummary, ModelCheck, SubsampleStability } from "./types";

/**
 * Smallest |peak cross-correlation| we report a lag for: the approximate 95%
 * white-noise band 2/√N, floored at 0.05 so that on very long samples an
 * economically trivial correlation is still treated as no signal.
 */
export const MIN_REPORTED_CORR = 0.05;

export function corrThreshold(sampleSize: number): number {
  if (!(sampleSize > 0)) return 1;
  return Math.max(MIN_REPORTED_CORR, 2 / Math.sqrt(sampleSize));
}

/**
 * Off-diagonal cells whose peak correlation is too weak to report a lag.
 * `threshold` is one number or a per-pair matrix; each is floored at MIN_REPORTED_CORR.
 */
export function weakPairs(peakCorr: number[][], threshold: number | number[][]): boolean[][] {
  return peakCorr.map((row, i) =>
    row.map((value, j) => {
      if (i === j) return false;
      const limit = Math.max(MIN_REPORTED_CORR, typeof threshold === "number" ? threshold : (threshold[i]?.[j] ?? 1));
      return !(Math.abs(value) >= limit);
    }),
  );
}

/**
 * Cells with a lag that clears the threshold but a negative sign: the pools moved in opposite directions
 * (a bounce or reversal), which is not one pool following the other, so no lead is read from them.
 */
export function inversePairs(peakCorr: number[][], weak: boolean[][]): boolean[][] {
  return peakCorr.map((row, i) => row.map((value, j) => i !== j && !weak[i]?.[j] && value < 0));
}

/** Per-pair threshold summary for display: the smallest and largest off-diagonal value. */
export function thresholdRange(threshold: number[][]): { min: number; max: number } | null {
  const values: number[] = [];
  threshold.forEach((row, i) => row.forEach((value, j) => i < j && Number.isFinite(value) && values.push(value)));
  return values.length ? { min: Math.min(...values), max: Math.max(...values) } : null;
}

export type BarShares = {
  /** At least one trade on the bar. */
  traded: number;
  /** A candle record exists and its volume is zero: a confirmed idle bar. */
  zeroVolume: number;
  /** No candle record at all. May be delayed indexing or an upstream gap, not necessarily no trade. */
  missing: number;
};

/** Share of pool-bars that traded, were confirmed zero-volume, or have no source record. */
export function barShares(traded: boolean[][], observed?: boolean[][]): BarShares {
  let total = 0;
  let tradedCount = 0;
  let missing = 0;
  traded.forEach((row, t) => {
    row.forEach((value, j) => {
      total++;
      if (value) tradedCount++;
      else if (observed && observed[t]?.[j] === false) missing++;
    });
  });
  if (!total) return { traded: 0, zeroVolume: 0, missing: 0 };
  return { traded: tradedCount / total, zeroVolume: (total - tradedCount - missing) / total, missing: missing / total };
}

/** Share of pool-bars with no trade, whether confirmed zero-volume or missing (close carried forward). */
export function staleShare(traded: boolean[][], observed?: boolean[][]): number {
  const shares = barShares(traded, observed);
  return shares.zeroVolume + shares.missing;
}

function sd(values: number[]): number {
  if (values.length < 2) return 0;
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (values.length - 1);
  return Math.sqrt(variance);
}

/**
 * Re-estimate the model on `blocks` contiguous, non-overlapping sub-windows.
 * The dispersion of the block midpoints is a rough read on sampling variability
 * through time. It is not a confidence interval: blocks are few, short, and not
 * independent draws.
 */
export function subsampleStability(logP: number[][], barSeconds: number, blocks = 3, ts?: number[]): SubsampleStability {
  const n = logP[0]?.length ?? 0;
  const barsPerBlock = Math.floor(logP.length / blocks);
  const mids: number[][] = Array.from({ length: n }, () => []);
  const leaders: number[] = [];
  /** Which of the `blocks` windows each entry of `mids[i]` / `leaders` came from. */
  const blockIndexes: number[] = [];
  let identified = 0;
  if (n >= 2 && barsPerBlock >= minObsFor(n)) {
    for (let b = 0; b < blocks; b++) {
      const slice = logP.slice(b * barsPerBlock, (b + 1) * barsPerBlock);
      let result: ReturnType<typeof discover>;
      try {
        result = discover(slice, barSeconds, { nullDraws: 0 });
      } catch {
        continue;
      }
      if (!result.identification.identified || !result.stable) continue;
      identified++;
      blockIndexes.push(b);
      let top = 0;
      for (let i = 0; i < n; i++) {
        const mid = result.isMid[i] ?? 0;
        mids[i]!.push(mid);
        if (mid > (result.isMid[top] ?? 0)) top = i;
      }
      leaders.push(top);
    }
  }
  const spread =
    identified >= 2
      ? mids.map((values) => ({ min: Math.min(...values), max: Math.max(...values), sd: sd(values) }))
      : null;
  const spans = ts
    ? Array.from({ length: blocks }, (_, b) => ({
        start: ts[b * barsPerBlock] ?? 0,
        end: (ts[(b + 1) * barsPerBlock - 1] ?? 0) + barSeconds,
      }))
    : undefined;
  return { blocks, barsPerBlock, identified, mids, spread, leaders, blockIndexes, spans };
}

/** One line on how the #1 midpoint changed across the identified sub-windows. Descriptive, not a confidence statement. */
export function leadershipSummary(stability: SubsampleStability | undefined, labels: string[]): string | null {
  if (!stability || stability.identified < 2) return null;
  const counts = new Map<number, number>();
  stability.leaders.forEach((leader) => counts.set(leader, (counts.get(leader) ?? 0) + 1));
  const parts = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0] - b[0])
    .map(([venue, count]) => `${labels[venue] ?? "A pool"} in ${count}`);
  const same = counts.size === 1;
  return same
    ? `${labels[stability.leaders[0]!] ?? "One pool"} has the highest midpoint in all ${stability.identified} sub-windows.`
    : `The highest midpoint changes between sub-windows: ${parts.join(", ")} of ${stability.identified}.`;
}

/** "First 2h", "Middle 2h", "Last 2h" for three blocks; "Block n · Xh" otherwise. */
export function blockLabels(blocks: number, seconds: number): string[] {
  const hours = seconds / 3600;
  const span = hours >= 1 ? `${Number.isInteger(hours) ? hours : hours.toFixed(1)}h` : `${Math.round(seconds / 60)}m`;
  return Array.from({ length: blocks }, (_, b) =>
    blocks === 3 ? `${["First", "Middle", "Last"][b]} ${span}` : `Block ${b + 1} · ${span}`,
  );
}

/** Compact tick labels for narrow screens: "0–2h", "2–4h", "4–6h" (or minutes for short windows). */
export function shortBlockLabels(blocks: number, seconds: number): string[] {
  const unit = seconds >= 3600 ? 3600 : 60;
  const suffix = unit === 3600 ? "h" : "m";
  const size = seconds / unit;
  const num = (value: number) => (Number.isInteger(value) ? String(value) : value.toFixed(1));
  return Array.from({ length: blocks }, (_, b) => `${num(b * size)}–${num((b + 1) * size)}${suffix}`);
}

function fmt(value: number, digits = 2): string {
  return Number.isFinite(value) ? value.toFixed(digits) : "—";
}

/** Plain checks a reader can audit. Thresholds mirror the gates in the estimator. */
export function modelChecks(args: {
  identification: IdentificationSummary;
  ggReliable: boolean;
  weakErrorCorrection: boolean;
  nObs: number;
  lags: number;
  nPools: number;
  stability?: SubsampleStability;
}): ModelCheck[] {
  const { identification } = args;
  const worstAdf = identification.spreadAdf.length ? Math.max(...identification.spreadAdf) : Number.NaN;
  const minSingular = identification.alphaSingular.length ? Math.min(...identification.alphaSingular) : Number.NaN;
  const checks: ModelCheck[] = [
    {
      id: "cointegration",
      label: "Spreads mean-revert",
      value: `worst ADF ${fmt(worstAdf)} vs ${ADF_CRITICAL_1PCT}`,
      pass: Number.isFinite(worstAdf) && worstAdf < ADF_CRITICAL_1PCT,
      note: "Each pool's log spread to the reference must reject a unit root at 1%, or the common price is not identified.",
    },
    {
      id: "identified",
      label: "Common trend identified",
      value: identification.identified ? "yes" : identification.reason ?? "no",
      pass: identification.identified,
      note: "Error-correction loadings have full rank and the innovation covariance factors without heavy regularization.",
    },
    {
      id: "conditioning",
      label: "Innovation covariance conditioning",
      value: `1/cond ${identification.omegaConditionInverse.toExponential(1)}`,
      pass: identification.omegaConditionInverse > 1e-8,
      note: "Very small values mean the pools' innovations are nearly collinear, which makes shares fragile.",
    },
    {
      id: "error_correction",
      label: "Error correction strength",
      value: `min σ(α) ${Number.isFinite(minSingular) ? minSingular.toExponential(1) : "—"}`,
      pass: !args.weakErrorCorrection,
      note: "Weak error correction makes Gonzalo–Granger weights unreliable; the ranking then uses the Hasbrouck midpoint only.",
    },
    {
      id: "gg",
      label: "Gonzalo–Granger weights usable",
      value: args.ggReliable ? "yes" : "no",
      pass: args.ggReliable,
      note: "Flagged when a component share is negative or error correction is weak.",
    },
    {
      id: "sample",
      label: "Sample size",
      value: `${args.nObs.toLocaleString("en-US")} bars · VECM lag ${args.lags}`,
      pass: args.nObs >= minObsFor(args.nPools) * 4,
      note: "Bars after alignment. The lag is chosen by AIC with every candidate fitted on the same rows and at least 20 residual degrees of freedom, then the winner is re-estimated on the full sample.",
    },
  ];
  if (args.stability) {
    const st = args.stability;
    const agree = st.leaders.length ? st.leaders.filter((leader) => leader === st.leaders[0]).length : 0;
    checks.push({
      id: "stability",
      label: "Sub-window stability",
      value:
        st.identified >= 2
          ? `${st.identified}/${st.blocks} windows identified · same #1 in ${agree}/${st.identified}`
          : `${st.identified}/${st.blocks} windows identified`,
      pass: st.identified >= 2 && agree === st.identified,
      note: "The sample is cut into contiguous thirds and re-estimated. Dispersion across them is a rough read on sampling variability, not a confidence interval.",
    });
  }
  return checks;
}
