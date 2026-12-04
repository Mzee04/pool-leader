import { hasbrouck, type Identification, type InformationShares } from "./hasbrouck";
import { lagCandidates, maxLagFor, xcorrLeadLag, type LeadLag, type LeadLagOptions } from "./leadlag";
import { aicOf, vecmFit } from "./vecm";
import { ADF_CRITICAL_1PCT, spreadAdf } from "./cointegration";
import type { Mat } from "./linalg";

export type Discovery = InformationShares &
  LeadLag & {
    lags: number;
    aic: number;
    lagSelection?: { commonRows: number; candidates: Array<{ p: number; aic: number }> };
  };

/**
 * Select the VECM lag by AIC on {1,2,3,5,8} (and up to 30 for 1-second bars),
 * then compute Hasbrouck bounds, Gonzalo–Granger shares, and cross-correlation lead-lag.
 * Column 0 of `logP` is the reference price.
 */
/** Per-bar log-return variance below this (std ≈ 1e-9, a hundred-thousandth of a basis point) is no innovation. */
export const MIN_RETURN_VARIANCE = 1e-18;

/** Sample variance of first differences per column. */
export function returnVariances(logP: Mat): number[] {
  const T = logP.length;
  const n = logP[0]?.length ?? 0;
  return Array.from({ length: n }, (_, i) => {
    if (T < 3) return 0;
    let sum = 0;
    let sq = 0;
    for (let t = 1; t < T; t++) {
      const r = logP[t]![i]! - logP[t - 1]![i]!;
      sum += r;
      sq += r * r;
    }
    const m = T - 1;
    const mean = sum / m;
    return Math.max(0, sq / m - mean * mean);
  });
}

function unidentified(n: number, identification: Identification): Discovery {
  const zeros = () => new Array<number>(n).fill(0);
  return {
    lags: 0,
    aic: Number.NaN,
    psi: zeros(),
    ggCs: zeros(),
    ggReliable: false,
    isLo: zeros(),
    isHi: zeros(),
    isMid: zeros(),
    isMidRaw: zeros(),
    nPerms: 0,
    weakErrorCorrection: true,
    stable: false,
    identification,
    ll: Array.from({ length: n }, zeros),
    bestLag: Array.from({ length: n }, zeros),
    peakCorr: Array.from({ length: n }, zeros),
    sampleSize: 0,
    nullThreshold: Array.from({ length: n }, zeros),
    nullDraws: 0,
    score: zeros(),
  } as Discovery;
}

/** Residual degrees of freedom the AIC lag search insists on beyond the regressor count. */
export const LAG_DF_MARGIN = 20;

/**
 * Smallest panel length for which at least lag 1 passes the lag search
 * (rows = T − p − 1 ≥ cols + margin with cols = n − 1 + p·n).
 */
export function minObsFor(n: number): number {
  return 2 * n + LAG_DF_MARGIN + 1;
}

const NO_FIT = {
  alphaSingular: [],
  omegaConditionInverse: 0,
  trendScale: 0,
  maxRelativeJitter: 0,
  failedOrderings: 0,
};

export type LagSelection = {
  p: number;
  aic: number;
  /** Candidate lags that had enough residual degrees of freedom, with their AIC on the common sample. */
  candidates: Array<{ p: number; aic: number }>;
  /** Dependent rows every candidate was fitted on. */
  commonRows: number;
};

/**
 * Choose the VECM lag by AIC with every candidate fitted on the same rows.
 * A longer lag loses its first observations, so comparing AICs from different
 * row counts favours whichever lag drops the fewest. The candidates are
 * therefore all fitted on the rows available to the longest feasible lag,
 * and only the winner is re-estimated on its own full sample.
 */
export function selectLag(logP: Mat, barSeconds: number): LagSelection | null {
  const T = logP.length;
  const n = logP[0]?.length ?? 0;
  const feasible = lagCandidates(barSeconds).filter((p) => {
    const rows = T - p - 1;
    const cols = n - 1 + p * n;
    return rows >= cols + LAG_DF_MARGIN;
  });
  if (!feasible.length) return null;
  const pMax = Math.max(...feasible);
  const candidates: Array<{ p: number; aic: number }> = [];
  for (const p of feasible) {
    const fit = vecmFit(logP, p, pMax);
    const aic = aicOf(fit.omega, p, n, fit.rows);
    if (Number.isFinite(aic)) candidates.push({ p, aic });
  }
  if (!candidates.length) return null;
  const best = candidates.reduce((a, b) => (b.aic < a.aic ? b : a));
  return { p: best.p, aic: best.aic, candidates, commonRows: T - 1 - pMax };
}

export function discover(logP: Mat, barSeconds = 60, leadLag: LeadLagOptions = {}): Discovery {
  const T = logP.length;
  const n = logP[0]?.length ?? 0;
  if (n < 2) throw new Error("Need at least two venues");
  if (n > 8) throw new Error("Refusing more than 8 venues");

  if (T < minObsFor(n)) {
    return unidentified(n, { identified: false, reason: "short_sample", ...NO_FIT });
  }

  // A venue whose price never moves carries no innovation. Any share it gets
  // would come from numerical regularization, not data, so stop here.
  const variances = returnVariances(logP);
  if (variances.some((value) => !(value > MIN_RETURN_VARIANCE))) {
    return unidentified(n, {
      identified: false,
      reason: "no_innovations",
      alphaSingular: [],
      omegaConditionInverse: 0,
      trendScale: 0,
      maxRelativeJitter: 0,
      failedOrderings: 0,
    });
  }

  // The VECM assumes every spread mean-reverts (law of one price). If a spread
  // looks like a random walk, α⊥ and the shares built on it are not identified.
  const adf = spreadAdf(logP, 1);
  if (adf.some((stat) => !(stat < ADF_CRITICAL_1PCT))) {
    return unidentified(n, {
      identified: false,
      reason: "no_cointegration",
      alphaSingular: [],
      omegaConditionInverse: 0,
      trendScale: 0,
      maxRelativeJitter: 0,
      failedOrderings: 0,
      spreadAdf: adf,
    });
  }

  const selection = selectLag(logP, barSeconds);
  if (!selection) return unidentified(n, { identified: false, reason: "short_sample", ...NO_FIT, spreadAdf: adf });
  const best = { p: selection.p, aic: selection.aic, fit: vecmFit(logP, selection.p) };

  const shares = hasbrouck(best.fit.alpha, best.fit.gamma, best.fit.omega, 1);
  shares.identification.spreadAdf = adf;
  const lead = xcorrLeadLag(logP, maxLagFor(barSeconds), leadLag);
  return {
    lags: best.p,
    aic: best.aic,
    lagSelection: { commonRows: selection.commonRows, candidates: selection.candidates },
    ...shares,
    ...lead,
  };
}

export { hasbrouck } from "./hasbrouck";
export type { Identification, IdentificationReason } from "./hasbrouck";
export { xcorrLeadLag, maxLagFor, lagCandidates } from "./leadlag";
export { vecmFit, aicOf } from "./vecm";
export { adfTStat, spreadAdf, ADF_CRITICAL_1PCT } from "./cointegration";
export { leftNullVector, ols, cholesky, permutations } from "./linalg";
