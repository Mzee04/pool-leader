import {
  leftNullVector,
  mulberry32,
  permutations,
  randomPermutations,
  singularValues,
  symmetricEigenvalues,
  type Mat,
} from "./linalg";
import { gammaOne, safeCholesky } from "./vecm";

/** Why the common-trend weights could not be pinned down from this sample. */
export type IdentificationReason =
  | "short_sample"
  | "no_innovations"
  | "no_cointegration"
  | "ill_conditioned"
  | "alpha_rank"
  | "weak_error_correction"
  | "regularization";

export type Identification = {
  identified: boolean;
  reason: IdentificationReason | null;
  /** Singular values of α, descending. All must be clearly non-zero for a unique α⊥. */
  alphaSingular: number[];
  /** Smallest / largest eigenvalue of Ω. Near zero means a venue has no own innovation. */
  omegaConditionInverse: number;
  /** |α⊥′ Γ(1) 1|, the normaliser of ψ. */
  trendScale: number;
  /** Largest ridge (relative to mean residual variance) any ordering needed. */
  maxRelativeJitter: number;
  /** Orderings whose Cholesky factor failed even after the capped ridge. */
  failedOrderings: number;
  /** ADF t-statistic of each spread against the reference (venue j at index j−1). */
  spreadAdf?: number[];
};

/** α is treated as zero below this largest singular value (adjustment per bar). */
export const ALPHA_ZERO = 1e-8;
/** σ_min(α)/σ_max(α) below this leaves the left null space more than one-dimensional. */
export const ALPHA_MIN_RATIO = 1e-6;
/** λ_min(Ω)/λ_max(Ω) below this means the residual covariance is singular. */
export const OMEGA_MIN_RATIO = 1e-10;
/** |α⊥′Γ(1)1| below this cannot normalise ψ. */
export const TREND_SCALE_MIN = 1e-8;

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
  identification: Identification;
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
  const alphaSingular = singularValues(alpha);
  const omegaEigen = symmetricEigenvalues(omega.map((row) => row.slice()));
  const omegaMax = omegaEigen[omegaEigen.length - 1] ?? 0;
  const omegaMin = omegaEigen[0] ?? 0;
  const omegaConditionInverse = omegaMax > 0 ? Math.max(0, omegaMin) / omegaMax : 0;
  let omegaTrace = 0;
  for (let i = 0; i < n; i++) omegaTrace += omega[i]?.[i] ?? 0;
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
  let maxRelativeJitter = 0;
  let failedOrderings = 0;

  for (const perm of perms) {
    const ordered = permuteMatrix(omega, perm);
    let factor: Mat;
    try {
      const regularized = safeCholesky(ordered);
      factor = regularized.L;
      if (regularized.relativeJitter > maxRelativeJitter) maxRelativeJitter = regularized.relativeJitter;
    } catch {
      failedOrderings += 1;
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

  const alphaMax = alphaSingular[0] ?? 0;
  const alphaMin = alphaSingular[alphaSingular.length - 1] ?? 0;
  let reason: IdentificationReason | null = null;
  if (!(omegaTrace > 0) || !Number.isFinite(omegaTrace)) reason = "no_innovations";
  else if (omegaConditionInverse < OMEGA_MIN_RATIO) reason = "ill_conditioned";
  else if (!(alphaMax >= ALPHA_ZERO) || alphaMin / alphaMax < ALPHA_MIN_RATIO) reason = "alpha_rank";
  else if (weakScale || Math.abs(scale) < TREND_SCALE_MIN) reason = "weak_error_correction";
  else if (failedOrderings > 0) reason = "regularization";
  const identification: Identification = {
    identified: reason === null,
    reason,
    alphaSingular,
    omegaConditionInverse,
    trendScale: Number.isFinite(scale) ? Math.abs(scale) : 0,
    maxRelativeJitter,
    failedOrderings,
  };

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
    identification,
  };
}
