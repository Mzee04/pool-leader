import {
  leftNullVector,
  mulberry32,
  permutations,
  randomPermutations,
  type Mat,
} from "./linalg";
import { gammaOne, safeCholesky } from "./vecm";

export type InformationShares = {
  /** Long-run impact weights ψ, proportional to α⊥. */
  psi: number[];
  /** Gonzalo–Granger component shares. Sign-invariant. */
  ggCs: number[];
  /** True when a component share is materially negative or the weights do not sum to one. */
  ggReliable: boolean;
  isLo: number[];
  isHi: number[];
  /** (lo+hi)/2 renormalised so the scoreboard sums to 1. */
  isMid: number[];
  /** Raw midpoints before renormalisation. */
  isMidRaw: number[];
  nPerms: number;
  /** |α⊥′ Γ(1) 1| is tiny when error correction is weak. */
  weakErrorCorrection: boolean;
  /** False when a bound or the midpoint is not a finite share. */
  stable: boolean;
};

function permuteMatrix(matrix: Mat, perm: number[]): Mat {
  return perm.map((i) => perm.map((j) => matrix[i][j]));
}

/**
 * Hasbrouck information-share bounds over Cholesky orderings, plus Gonzalo–Granger
 * component share. For n ≤ 6 every ordering is evaluated (n!). Above that, 720
 * deterministic random orderings are used.
 */
export function hasbrouck(
  alpha: Mat,
  gamma: Mat[],
  omega: Mat,
  seed = 1,
): InformationShares {
  const n = alpha.length;
  const alphaPerp = leftNullVector(alpha);
  const G1 = gammaOne(gamma);
  const ones = new Array<number>(n).fill(1);
  let scale = 0;
  for (let i = 0; i < n; i++) {
    let row = 0;
    for (let j = 0; j < n; j++) row += G1[i][j] * ones[j];
    scale += alphaPerp[i] * row;
  }
  const perpNorm = Math.hypot(...alphaPerp) || 1;
  const weakScale = !Number.isFinite(scale) || Math.abs(scale) < 1e-8;
  const psi = alphaPerp.map((value) => value / (weakScale ? perpNorm : scale));
  const weight = alphaPerp.reduce((sum, value) => sum + value, 0);
  const weakWeight = !Number.isFinite(weight) || Math.abs(weight) < 1e-8;
  const ggCs = weakWeight ? alphaPerp.map(() => 0) : alphaPerp.map((value) => value / weight);

  const perms = n <= 6 ? permutations(n) : randomPermutations(n, 720, mulberry32(seed));
  const isLo = new Array<number>(n).fill(Number.POSITIVE_INFINITY);
  const isHi = new Array<number>(n).fill(Number.NEGATIVE_INFINITY);

  for (const perm of perms) {
    const ordered = permuteMatrix(omega, perm);
    let factor: ReturnType<typeof safeCholesky>;
    try {
      factor = safeCholesky(ordered);
    } catch {
      continue;
    }
    const psiP = perm.map((index) => psi[index]);
    const projected = new Array<number>(n).fill(0);
    for (let j = 0; j < n; j++) {
      let sum = 0;
      for (let i = 0; i < n; i++) sum += psiP[i] * factor[i][j];
      projected[j] = sum;
    }
    let denom = 0;
    for (const value of projected) denom += value * value;
    if (!(denom > 0)) continue;
    for (let a = 0; a < n; a++) {
      const share = (projected[a] * projected[a]) / denom;
      const index = perm[a];
      if (share < isLo[index]) isLo[index] = share;
      if (share > isHi[index]) isHi[index] = share;
    }
  }

  const finite = (value: number, fallback = 0) => (Number.isFinite(value) ? value : fallback);
  const cleanLo = isLo.map((value) => finite(value));
  const cleanHi = isHi.map((value) => finite(value));
  const isMidRaw = cleanLo.map((lo, i) => (lo + cleanHi[i]!) / 2);
  const midSum = isMidRaw.reduce((sum, value) => sum + finite(value), 0);
  const isMid = midSum > 0 ? isMidRaw.map((value) => finite(value) / midSum) : cleanLo.map(() => 0);
  const stable = isLo.every(Number.isFinite) && isHi.every(Number.isFinite) && midSum > 0;

  const materiallyNegative = ggCs.some((value) => value < -1e-4);
  const sumOff = Math.abs(ggCs.reduce((sum, value) => sum + finite(value), 0) - 1) > 1e-3;
  const weakErrorCorrection = weakScale;
  const ggReliable =
    !weakWeight &&
    !materiallyNegative &&
    !sumOff &&
    !weakErrorCorrection &&
    ggCs.every((value) => Number.isFinite(value) && value <= 1.5);

  return {
    psi: psi.map((value) => finite(value)),
    ggCs: ggCs.map((value) => finite(value)),
    ggReliable,
    isLo: cleanLo,
    isHi: cleanHi,
    isMid,
    isMidRaw,
    nPerms: perms.length,
    weakErrorCorrection,
    stable,
  };
}
