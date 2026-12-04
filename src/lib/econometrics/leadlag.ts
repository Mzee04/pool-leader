import type { Mat } from "./linalg";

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
};

/**
 * Cross-correlation lead-lag on standardised returns.
 * Matches proto/leadlag.py `xcorr_leadlag`.
 */
export function xcorrLeadLag(logP: Mat, maxLag: number): LeadLag {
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

  const ll = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (_, j) => leadMass[i][j] - leadMass[j][i]),
  );
  const score = ll.map((row) => {
    const total = row.reduce((sum, value) => sum + value, 0);
    return n > 1 ? total / (n - 1) : 0;
  });
  return { score, bestLag, ll, peakCorr, sampleSize: len };
}

export function maxLagFor(barSeconds: number): number {
  if (barSeconds <= 1) return 30;
  if (barSeconds <= 15) return 12;
  return 5;
}

export function lagCandidates(barSeconds: number): number[] {
  return barSeconds <= 1 ? [1, 2, 3, 5, 8, 13, 21, 30] : [1, 2, 3, 5, 8];
}
