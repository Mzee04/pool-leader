import { addDiag, choleskyRegularized, logDetSpd, ols, type Mat } from "./linalg";

export type VecmFit = {
  alpha: Mat;
  gamma: Mat[];
  omega: Mat;
  /** Residual rows the fit used. */
  rows: number;
};

/**
 * VECM with known cointegrating spreads against column 0 (law of one price).
 *
 *   Δp_t = α s_{t−1} + Σ_{j=1..p} Γ_j Δp_{t−j} + ε_t
 *
 * No intercept. Indexing matches proto/leadlag.py `vecm_fit`.
 * `alpha` is n×(n−1). Each `gamma[j]` is n×n in equation-row, regressor-column form.
 *
 * `startAt` is the first differenced row used as a dependent observation (default `p`,
 * the whole usable sample). Passing the longest candidate lag fits every candidate on
 * the same rows, which is what an information criterion needs to be comparable.
 */
export function vecmFit(logP: Mat, p: number, startAt: number = p): VecmFit {
  const T = logP.length;
  const n = logP[0]?.length ?? 0;
  if (n < 2) throw new Error("VECM needs at least two price series");
  if (p < 1) throw new Error("VECM lag must be at least 1");
  if (startAt < p) throw new Error("The estimation sample cannot start before the longest lag");

  const dP: Mat = [];
  for (let t = 0; t < T - 1; t++) {
    const row = new Array<number>(n);
    for (let i = 0; i < n; i++) row[i] = logP[t + 1][i] - logP[t][i];
    dP.push(row);
  }

  const spreads: Mat = [];
  for (let t = 0; t < T; t++) {
    const row = new Array<number>(n - 1);
    for (let j = 1; j < n; j++) row[j - 1] = logP[t][j] - logP[t][0];
    spreads.push(row);
  }

  const k = n - 1;
  const rows = T - 1 - startAt;
  const cols = k + p * n;
  if (rows <= cols) throw new Error("Not enough observations for this VECM lag");

  const X: Mat = Array.from({ length: rows }, () => new Array(cols).fill(0));
  const Y: Mat = Array.from({ length: rows }, () => new Array(n).fill(0));
  for (let i = 0; i < rows; i++) {
    for (let c = 0; c < n; c++) Y[i][c] = dP[startAt + i][c];
    for (let c = 0; c < k; c++) X[i][c] = spreads[startAt + i][c];
    for (let j = 1; j <= p; j++) {
      const src = dP[startAt - j + i];
      const base = k + (j - 1) * n;
      for (let c = 0; c < n; c++) X[i][base + c] = src[c];
    }
  }

  const B = ols(X, Y);
  const alpha: Mat = Array.from({ length: n }, (_, eq) =>
    Array.from({ length: k }, (_, r) => B[r][eq]),
  );
  const gamma: Mat[] = [];
  for (let j = 0; j < p; j++) {
    gamma.push(
      Array.from({ length: n }, (_, eq) =>
        Array.from({ length: n }, (_, r) => B[k + j * n + r][eq]),
      ),
    );
  }

  const omega = Array.from({ length: n }, () => new Array(n).fill(0));
  for (let i = 0; i < rows; i++) {
    const residual = new Array<number>(n).fill(0);
    for (let r = 0; r < cols; r++) {
      for (let eq = 0; eq < n; eq++) residual[eq] += X[i][r] * B[r][eq];
    }
    for (let eq = 0; eq < n; eq++) residual[eq] = Y[i][eq] - residual[eq];
    for (let a = 0; a < n; a++) {
      for (let b = 0; b < n; b++) omega[a][b] += residual[a] * residual[b];
    }
  }
  for (let a = 0; a < n; a++) {
    for (let b = 0; b < n; b++) omega[a][b] /= rows;
  }

  return { alpha, gamma, omega, rows };
}

export function aicOf(omega: Mat, p: number, n: number, rows: number): number {
  const jittered = addDiag(omega, 1e-18);
  return logDetSpd(jittered) + (2 * (p * n * n + (n - 1) * n)) / rows;
}

export function gammaOne(gamma: Mat[]): Mat {
  const n = gamma[0]?.length ?? 0;
  const G = Array.from({ length: n }, (_, i) => {
    const row = new Array<number>(n).fill(0);
    row[i] = 1;
    return row;
  });
  for (const lag of gamma) {
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) G[i][j] -= lag[i][j];
    }
  }
  return G;
}

/** Symmetrise a covariance before Cholesky. Numerical dust can break PD. */
export function symmetric(a: Mat): Mat {
  const n = a.length;
  const out = a.map((row) => row.slice());
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const value = 0.5 * (out[i][j] + out[j][i]);
      out[i][j] = value;
      out[j][i] = value;
    }
  }
  return out;
}

export function safeCholesky(omega: Mat) {
  return choleskyRegularized(symmetric(omega));
}
