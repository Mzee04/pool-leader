/** Small dense linear algebra. Sized for VECM systems with n ≤ 8 venues. */

export type Mat = number[][];

export function zeros(rows: number, cols: number): Mat {
  return Array.from({ length: rows }, () => new Array(cols).fill(0));
}

export function identity(n: number): Mat {
  const m = zeros(n, n);
  for (let i = 0; i < n; i++) m[i][i] = 1;
  return m;
}

export function transpose(a: Mat): Mat {
  const rows = a.length;
  const cols = a[0]?.length ?? 0;
  const out = zeros(cols, rows);
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) out[j][i] = a[i][j];
  }
  return out;
}

export function matVec(a: Mat, x: number[]): number[] {
  return a.map((row) => row.reduce((sum, v, j) => sum + v * x[j], 0));
}

export function sub(a: Mat, b: Mat): Mat {
  return a.map((row, i) => row.map((v, j) => v - b[i][j]));
}

export function addDiag(a: Mat, jitter: number): Mat {
  return a.map((row, i) => row.map((v, j) => v + (i === j ? jitter : 0)));
}

/**
 * Householder QR least squares. X is m×k, Y is m×n, returns B (k×n) minimising ||XB − Y||.
 * Matches a full-rank numpy.linalg.lstsq solve for the systems this app estimates.
 */
export function ols(X: Mat, Y: Mat): Mat {
  const m = X.length;
  const k = X[0]?.length ?? 0;
  const n = Y[0]?.length ?? 0;
  if (m === 0 || k === 0) return zeros(k, n);

  const A = X.map((row) => row.slice());
  const QY = Y.map((row) => row.slice());

  for (let col = 0; col < k; col++) {
    let sigma = 0;
    for (let i = col; i < m; i++) sigma += A[i][col] * A[i][col];
    if (sigma < 1e-22) {
      A[col][col] = 0;
      continue;
    }
    const norm = Math.sqrt(sigma);
    const u0 = A[col][col] + (A[col][col] >= 0 ? norm : -norm);
    const v = new Array<number>(m - col);
    v[0] = u0;
    for (let i = col + 1; i < m; i++) v[i - col] = A[i][col];
    let vnorm2 = 0;
    for (const value of v) vnorm2 += value * value;
    const beta = 2 / vnorm2;

    const apply = (M: Mat, c0: number, c1: number) => {
      for (let c = c0; c < c1; c++) {
        let dot = 0;
        for (let i = 0; i < v.length; i++) dot += v[i] * M[col + i][c];
        const coeff = beta * dot;
        for (let i = 0; i < v.length; i++) M[col + i][c] -= coeff * v[i];
      }
    };
    apply(A, col, k);
    apply(QY, 0, n);
  }

  const B = zeros(k, n);
  for (let eq = 0; eq < n; eq++) {
    for (let i = k - 1; i >= 0; i--) {
      let sum = QY[i][eq];
      for (let j = i + 1; j < k; j++) sum -= A[i][j] * B[j][eq];
      const diag = A[i][i];
      B[i][eq] = Math.abs(diag) < 1e-14 ? 0 : sum / diag;
    }
  }
  return B;
}

/** Lower-triangular Cholesky. Throws if a pivot is not positive. */
export function cholesky(a: Mat): Mat {
  const n = a.length;
  const L = zeros(n, n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let sum = a[i][j];
      for (let k = 0; k < j; k++) sum -= L[i][k] * L[j][k];
      if (i === j) {
        if (!(sum > 0)) throw new Error("Matrix is not positive definite");
        L[i][j] = Math.sqrt(sum);
      } else {
        L[i][j] = sum / L[j][j];
      }
    }
  }
  return L;
}

const JITTERS = [1e-18, 1e-12, 1e-8, 1e-6, 1e-4];

export function choleskyWithJitter(a: Mat): Mat {
  let last: unknown;
  for (const jitter of JITTERS) {
    try {
      return cholesky(addDiag(a, jitter));
    } catch (error) {
      last = error;
    }
  }
  throw last instanceof Error ? last : new Error("Cholesky failed");
}

/** log det of a symmetric positive definite matrix, via Cholesky (no underflow). */
export function logDetSpd(a: Mat): number {
  const L = choleskyWithJitter(a);
  let sum = 0;
  for (let i = 0; i < L.length; i++) sum += 2 * Math.log(L[i][i]);
  return sum;
}

/**
 * Symmetric Jacobi eigendecomposition. `vectors[row][col]` stores eigenvector `col`.
 * Sufficient for the n×n Gram matrix of a VECM loading (n ≤ 8).
 */
export function jacobiEigen(matrix: Mat): { values: number[]; vectors: Mat } {
  const n = matrix.length;
  const A = matrix.map((row) => row.slice());
  const V = identity(n);
  const maxIter = 32 + n * n * 4;

  for (let iter = 0; iter < maxIter; iter++) {
    let p = 0;
    let q = 1;
    let max = 0;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const value = Math.abs(A[i][j]);
        if (value > max) {
          max = value;
          p = i;
          q = j;
        }
      }
    }
    if (max < 1e-15) break;

    const app = A[p][p];
    const aqq = A[q][q];
    const apq = A[p][q];
    const tau = (aqq - app) / (2 * apq);
    const t = Math.sign(tau || 1) / (Math.abs(tau) + Math.sqrt(1 + tau * tau));
    const c = 1 / Math.sqrt(1 + t * t);
    const s = t * c;

    A[p][p] = c * c * app - 2 * s * c * apq + s * s * aqq;
    A[q][q] = s * s * app + 2 * s * c * apq + c * c * aqq;
    A[p][q] = 0;
    A[q][p] = 0;

    for (let k = 0; k < n; k++) {
      if (k === p || k === q) continue;
      const aik = A[k][p];
      const aiq = A[k][q];
      const nextP = c * aik - s * aiq;
      const nextQ = s * aik + c * aiq;
      A[k][p] = nextP;
      A[p][k] = nextP;
      A[k][q] = nextQ;
      A[q][k] = nextQ;
    }

    for (let k = 0; k < n; k++) {
      const vip = V[k][p];
      const viq = V[k][q];
      V[k][p] = c * vip - s * viq;
      V[k][q] = s * vip + c * viq;
    }
  }

  return { values: A.map((row, i) => row[i]), vectors: V };
}

/** Last left singular vector of an n×(n−1) loading: the left null of α. */
export function leftNullVector(alpha: Mat): number[] {
  const n = alpha.length;
  const k = alpha[0]?.length ?? 0;
  const gram = zeros(n, n);
  for (let i = 0; i < n; i++) {
    for (let j = i; j < n; j++) {
      let sum = 0;
      for (let c = 0; c < k; c++) sum += alpha[i][c] * alpha[j][c];
      gram[i][j] = sum;
      gram[j][i] = sum;
    }
  }
  const { values, vectors } = jacobiEigen(gram);
  let minAt = 0;
  for (let i = 1; i < values.length; i++) {
    if (values[i] < values[minAt]) minAt = i;
  }
  return vectors.map((row) => row[minAt]);
}

/** Lexicographic permutations. The Hasbrouck min/max is order-invariant; lex order matches itertools. */
export function permutations(n: number): number[][] {
  const out: number[][] = [];
  const row: number[] = [];
  const used = new Array<boolean>(n).fill(false);
  const walk = () => {
    if (row.length === n) {
      out.push(row.slice());
      return;
    }
    for (let i = 0; i < n; i++) {
      if (used[i]) continue;
      used[i] = true;
      row.push(i);
      walk();
      row.pop();
      used[i] = false;
    }
  };
  walk();
  return out;
}

export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function randomPermutations(n: number, count: number, rng: () => number): number[][] {
  const out: number[][] = [];
  const seen = new Set<string>();
  const guard = count * 20;
  let draws = 0;
  while (out.length < count && draws < guard) {
    draws++;
    const items = Array.from({ length: n }, (_, i) => i);
    for (let i = n - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const swap = items[i];
      items[i] = items[j];
      items[j] = swap;
    }
    const key = items.join(",");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(items);
  }
  return out;
}
