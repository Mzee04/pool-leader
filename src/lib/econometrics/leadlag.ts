import { mulberry32, type Mat } from "./linalg";

export type LeadLag = {
  /** Mean signed lead. Positive means this venue leads the others. */
  score: number[];
  /**
   * bestLag[i][j] is the lag k (in bars) maximising |corr(r_i,t, r_j,t+k)|.
   * Positive k means i's return lines up with j's later return: i leads j.
   */
  bestLag: number[][];
  /** LL[i][j] = Σ_{k>0} ρ_ij(k)² − Σ_{k>0} ρ_ji(k)². Positive means i leads j. */
  ll: number[][];
  /** peakCorr[i][j] is the signed cross-correlation at `bestLag[i][j]` (diagonal 1). */
  peakCorr: number[][];
  /** Returns used per pair, so callers can judge the white-noise band (≈ 2/√len). */
  sampleSize: number;
  /**
   * nullThreshold[i][j]: the `quantile` of max over all lags of |ρ| between venue i and a circularly shifted copy of
   * venue j (same for [j][i]). A peak below it is what searching 2·maxLag+1 lags finds in series with no link.
   */
  nullThreshold: number[][];
  /** Number of shifted copies behind `nullThreshold` (0 when it was not simulated). */
  nullDraws: number;
};

export type LeadLagOptions = {
  /** Circular-shift copies per venue pair. 0 skips the simulation and falls back to 2/√N. */
  nullDraws?: number;
  quantile?: number;
  seed?: number;
};

/** Mean of z_i[t]·z_j[t+k] over the overlap, for a (possibly shifted) j. */
function crossAt(zi: number[], zj: number[], k: number): number {
  const len = zi.length;
  let sum = 0;
  let count: number;
  if (k >= 0) {
    count = len - k;
    for (let t = 0; t < count; t++) sum += zi[t]! * zj[t + k]!;
  } else {
    count = len + k;
    for (let t = 0; t < count; t++) sum += zi[t - k]! * zj[t]!;
  }
  return count > 0 ? sum / count : 0;
}

/** Draws that fit a work budget of roughly 3·10⁸ multiply-adds, between 40 and 200. */
export function defaultNullDraws(pairs: number, lags: number, len: number): number {
  const per = Math.max(1, pairs * lags * len);
  return Math.max(40, Math.min(200, Math.floor(3e8 / per)));
}

/**
 * Cross-correlation lead-lag on standardised returns.
 * Matches proto/leadlag.py `xcorr_leadlag`.
 */
export function xcorrLeadLag(logP: Mat, maxLag: number, options: LeadLagOptions = {}): LeadLag {
  const T = logP.length;
  const n = logP[0]?.length ?? 0;
  const returns: Mat = [];
  for (let t = 1; t < T; t++) {
    const row = new Array<number>(n);
    for (let i = 0; i < n; i++) row[i] = logP[t][i] - logP[t - 1][i];
    returns.push(row);
  }
  const len = returns.length;
  const mean = new Array<number>(n).fill(0);
  const std = new Array<number>(n).fill(0);
  for (const row of returns) {
    for (let i = 0; i < n; i++) mean[i] += row[i];
  }
  for (let i = 0; i < n; i++) mean[i] /= len;
  for (const row of returns) {
    for (let i = 0; i < n; i++) {
      const d = row[i] - mean[i];
      std[i] += d * d;
    }
  }
  for (let i = 0; i < n; i++) std[i] = Math.sqrt(std[i] / len) + 1e-12;
  const z = returns.map((row) => row.map((value, i) => (value - mean[i]) / std[i]));

  const leadMass = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  const bestLag = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  const peakCorr: number[][] = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)));

  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      if (i === j) continue;
      const cc = new Array<number>(2 * maxLag + 1);
      for (let k = -maxLag; k <= maxLag; k++) {
        let sum = 0;
        let count = 0;
        if (k >= 0) {
          count = len - k;
          for (let t = 0; t < count; t++) sum += z[t][i] * z[t + k][j];
        } else {
          count = len + k;
          for (let t = 0; t < count; t++) sum += z[t - k][i] * z[t][j];
        }
        cc[k + maxLag] = count > 0 ? sum / count : 0;
      }
      let mass = 0;
      for (let k = maxLag + 1; k < cc.length; k++) mass += cc[k] * cc[k];
      leadMass[i][j] = mass;
      let bestAt = 0;
      let bestAbs = -1;
      for (let k = 0; k < cc.length; k++) {
        const mag = Math.abs(cc[k]);
        if (mag > bestAbs) {
          bestAbs = mag;
          bestAt = k;
        }
      }
      bestLag[i][j] = bestAt - maxLag;
      peakCorr[i][j] = cc[bestAt] ?? 0;
    }
  }

  // Max-over-lags null by circular shifts. Shifting one series by a random offset
  // keeps both series' own autocorrelation and volatility clustering intact and
  // removes only the link between them, so the null accounts for searching every
  // lag and for temporal dependence.
  const pairs = (n * (n - 1)) / 2;
  const lagsSearched = 2 * maxLag + 1;
  const draws = options.nullDraws ?? defaultNullDraws(pairs, lagsSearched, len);
  const quantile = options.quantile ?? 0.99;
  const fallback = len > 0 ? 2 / Math.sqrt(len) : 1;
  const nullThreshold: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(fallback));
  if (draws > 0 && len > 4 * maxLag + 20) {
    const rng = mulberry32(options.seed ?? 20261204);
    const minShift = Math.max(2 * maxLag + 1, Math.floor(len / 10));
    const span = len - 2 * minShift;
    const cols = Array.from({ length: n }, (_, i) => z.map((row) => row[i]!));
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const peaks: number[] = [];
        for (let d = 0; d < draws; d++) {
          const shift = minShift + Math.floor(rng() * span);
          const shifted = new Array<number>(len);
          const source = cols[j]!;
          for (let t = 0; t < len; t++) shifted[t] = source[(t + shift) % len]!;
          let peak = 0;
          for (let k = -maxLag; k <= maxLag; k++) peak = Math.max(peak, Math.abs(crossAt(cols[i]!, shifted, k)));
          peaks.push(peak);
        }
        peaks.sort((a, b) => a - b);
        const value = peaks[Math.min(peaks.length - 1, Math.ceil(quantile * peaks.length) - 1)]!;
        nullThreshold[i]![j] = value;
        nullThreshold[j]![i] = value;
      }
    }
  }

  const ll = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (_, j) => leadMass[i][j] - leadMass[j][i]),
  );
  const score = ll.map((row) => {
    const total = row.reduce((sum, value) => sum + value, 0);
    return n > 1 ? total / (n - 1) : 0;
  });
  return { score, bestLag, ll, peakCorr, sampleSize: len, nullThreshold, nullDraws: draws > 0 && len > 4 * maxLag + 20 ? draws : 0 };
}

export function maxLagFor(barSeconds: number): number {
  if (barSeconds <= 1) return 30;
  if (barSeconds <= 15) return 12;
  return 5;
}

export function lagCandidates(barSeconds: number): number[] {
  return barSeconds <= 1 ? [1, 2, 3, 5, 8, 13, 21, 30] : [1, 2, 3, 5, 8];
}
