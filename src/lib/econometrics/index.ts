import { hasbrouck, type Identification, type InformationShares } from "./hasbrouck";
import { lagCandidates, maxLagFor, xcorrLeadLag, type LeadLag } from "./leadlag";
import { aicOf, vecmFit } from "./vecm";
import { ADF_CRITICAL_1PCT, spreadAdf } from "./cointegration";
import type { Mat } from "./linalg";

export type Discovery = InformationShares &
  LeadLag & {
    lags: number;
    aic: number;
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

export function discover(logP: Mat, barSeconds = 60): Discovery {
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

  let best: { aic: number; p: number; fit: ReturnType<typeof vecmFit> } | null = null;
  for (const p of lagCandidates(barSeconds)) {
    const rows = T - p - 1;
    const cols = n - 1 + p * n;
    // Keep residual degrees of freedom so a one-hour minute sample cannot pick lag 8.
    if (rows < cols + LAG_DF_MARGIN) continue;
    const fit = vecmFit(logP, p);
    const aic = aicOf(fit.omega, p, n, rows);
    if (!Number.isFinite(aic)) continue;
    if (!best || aic < best.aic) best = { aic, p, fit };
  }
  if (!best) return unidentified(n, { identified: false, reason: "short_sample", ...NO_FIT, spreadAdf: adf });

  const shares = hasbrouck(best.fit.alpha, best.fit.gamma, best.fit.omega, 1);
  shares.identification.spreadAdf = adf;
  const lead = xcorrLeadLag(logP, maxLagFor(barSeconds));
  return { lags: best.p, aic: best.aic, ...shares, ...lead };
}

export { hasbrouck } from "./hasbrouck";
export type { Identification, IdentificationReason } from "./hasbrouck";
export { xcorrLeadLag, maxLagFor, lagCandidates } from "./leadlag";
export { vecmFit } from "./vecm";
export { adfTStat, spreadAdf, ADF_CRITICAL_1PCT } from "./cointegration";
export { leftNullVector, ols, cholesky, permutations } from "./linalg";
