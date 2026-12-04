import { cholesky, ols, type Mat } from "./linalg";

/**
 * MacKinnon (2010) asymptotic 1% critical value for the Dickey–Fuller t-test
 * with a constant and no trend. A spread whose statistic is above this cannot
 * be told apart from a random walk.
 */
export const ADF_CRITICAL_1PCT = -3.43;

/**
 * Augmented Dickey–Fuller t-statistic on ρ in
 *   Δs_t = c + ρ s_{t−1} + Σ_{j=1..lags} φ_j Δs_{t−j} + e_t.
 * Returns NaN when the regression is degenerate (for example a constant spread).
 */
export function adfTStat(series: number[], lags = 1): number {
  const T = series.length;
  const rows = T - 1 - lags;
  const k = 2 + lags;
  if (rows <= k + 5) return Number.NaN;
  const X: Mat = [];
  const Y: Mat = [];
  for (let t = lags + 1; t < T; t++) {
    const row = [1, series[t - 1]!];
    for (let j = 1; j <= lags; j++) row.push(series[t - j]! - series[t - j - 1]!);
    X.push(row);
    Y.push([series[t]! - series[t - 1]!]);
  }
  const B = ols(X, Y);
  let rss = 0;
  for (let i = 0; i < X.length; i++) {
    let fit = 0;
    for (let c = 0; c < k; c++) fit += X[i]![c]! * B[c]![0]!;
    const e = Y[i]![0]! - fit;
    rss += e * e;
  }
  const s2 = rss / (X.length - k);
  if (!(s2 > 0)) return Number.NaN;
  // (X'X)^{-1}[1][1] via Cholesky of X'X.
  const xtx: Mat = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  for (const row of X) {
    for (let a = 0; a < k; a++) for (let b = 0; b < k; b++) xtx[a]![b]! += row[a]! * row[b]!;
  }
  let L: Mat;
  try {
    L = cholesky(xtx);
  } catch {
    return Number.NaN;
  }
  // Solve (X'X) v = e_1 and read v[1].
  const e1 = new Array<number>(k).fill(0);
  e1[1] = 1;
  const y = new Array<number>(k).fill(0);
  for (let i = 0; i < k; i++) {
    let sum = e1[i]!;
    for (let j = 0; j < i; j++) sum -= L[i]![j]! * y[j]!;
    y[i] = sum / L[i]![i]!;
  }
  const v = new Array<number>(k).fill(0);
  for (let i = k - 1; i >= 0; i--) {
    let sum = y[i]!;
    for (let j = i + 1; j < k; j++) sum -= L[j]![i]! * v[j]!;
    v[i] = sum / L[i]![i]!;
  }
  const se = Math.sqrt(s2 * v[1]!);
  if (!(se > 0)) return Number.NaN;
  return B[1]![0]! / se;
}

/**
 * Law of one price check: each log spread against column 0 should mean-revert.
 * Returns the ADF statistic per spread (index j−1 for venue j).
 */
export function spreadAdf(logP: Mat, lags = 1): number[] {
  const n = logP[0]?.length ?? 0;
  const out: number[] = [];
  for (let j = 1; j < n; j++) {
    out.push(adfTStat(logP.map((row) => row[j]! - row[0]!), lags));
  }
  return out;
}
