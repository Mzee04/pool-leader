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

/** Off-diagonal cells whose peak correlation is too weak to report a lag. */
export function weakPairs(peakCorr: number[][], threshold: number): boolean[][] {
  return peakCorr.map((row, i) => row.map((value, j) => i !== j && !(Math.abs(value) >= threshold)));
}

/** Share of pool-bars with no trade, where the close was carried forward. */
export function staleShare(traded: boolean[][]): number {
  let total = 0;
  let idle = 0;
  for (const row of traded) {
    for (const value of row) {
      total++;
      if (!value) idle++;
    }
  }
  return total ? idle / total : 0;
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
export function subsampleStability(logP: number[][], barSeconds: number, blocks = 3): SubsampleStability {
  const n = logP[0]?.length ?? 0;
  const barsPerBlock = Math.floor(logP.length / blocks);
  const mids: number[][] = Array.from({ length: n }, () => []);
  const leaders: number[] = [];
  let identified = 0;
  if (n >= 2 && barsPerBlock >= minObsFor(n)) {
    for (let b = 0; b < blocks; b++) {
      const slice = logP.slice(b * barsPerBlock, (b + 1) * barsPerBlock);
      let result: ReturnType<typeof discover>;
      try {
        result = discover(slice, barSeconds);
      } catch {
        continue;
      }
      if (!result.identification.identified || !result.stable) continue;
      identified++;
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
  return { blocks, barsPerBlock, identified, mids, spread, leaders };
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
      note: "Bars after alignment; the lag is chosen by AIC with at least 20 residual degrees of freedom.",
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
