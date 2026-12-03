import { hasbrouck, type InformationShares } from "./hasbrouck";
import { lagCandidates, maxLagFor, xcorrLeadLag, type LeadLag } from "./leadlag";
import { aicOf, vecmFit } from "./vecm";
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
export function discover(logP: Mat, barSeconds = 60): Discovery {
  const T = logP.length;
  const n = logP[0]?.length ?? 0;
  if (n < 2) throw new Error("Need at least two venues");
  if (n > 8) throw new Error("Refusing more than 8 venues");

  let best: { aic: number; p: number; fit: ReturnType<typeof vecmFit> } | null = null;
  for (const p of lagCandidates(barSeconds)) {
    const rows = T - p - 1;
    const cols = n - 1 + p * n;
    // Keep residual degrees of freedom so a one-hour minute sample cannot pick lag 8.
    if (rows < cols + 20) continue;
    const fit = vecmFit(logP, p);
    const aic = aicOf(fit.omega, p, n, rows);
    if (!Number.isFinite(aic)) continue;
    if (!best || aic < best.aic) best = { aic, p, fit };
  }
  if (!best) throw new Error("Not enough overlapping observations to estimate a VECM");

  const shares = hasbrouck(best.fit.alpha, best.fit.gamma, best.fit.omega, 1);
  const lead = xcorrLeadLag(logP, maxLagFor(barSeconds));
  return { lags: best.p, aic: best.aic, ...shares, ...lead };
}

export { hasbrouck } from "./hasbrouck";
export { xcorrLeadLag, maxLagFor, lagCandidates } from "./leadlag";
export { vecmFit } from "./vecm";
export { leftNullVector, ols, cholesky, permutations } from "./linalg";
