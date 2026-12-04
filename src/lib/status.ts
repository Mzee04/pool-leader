/**
 * A venue leads only when its lower Hasbrouck bound sits strictly above every
 * other venue's upper bound. Overlap with any competitor, not just the runner-up,
 * means the ordering is still contested.
 */
export function discoveryStatus(isLo: number[], isHi: number[], ranked: number[]): "leader" | "contested" {
  const top = ranked[0];
  if (top === undefined) return "contested";
  const lower = isLo[top] ?? 0;
  if (!Number.isFinite(lower)) return "contested";
  const overlaps = ranked.slice(1).some((index) => {
    const upper = isHi[index] ?? 1;
    return !Number.isFinite(upper) || upper >= lower;
  });
  return overlaps ? "contested" : "leader";
}

/**
 * Ordering bounds put on the same scale as the headline share. The headline is the midpoint of the raw bounds divided
 * by the sum of every pool's raw midpoint (so the column sums to 100%); the same divisor is applied to the lower and
 * upper bound, so lo <= mid <= hi always holds and rank/overlap relations are unchanged. Raw bounds are kept alongside.
 */
export function normalizeBounds(
  isLo: number[],
  isHi: number[],
): { lo: number[]; hi: number[]; mid: number[]; scale: number } {
  const rawMid = isLo.map((lo, i) => (lo + (isHi[i] ?? 0)) / 2);
  const scale = rawMid.reduce((sum, value) => sum + (Number.isFinite(value) ? value : 0), 0);
  if (!(scale > 0)) return { lo: isLo.map(() => 0), hi: isHi.map(() => 0), mid: isLo.map(() => 0), scale: 0 };
  return {
    lo: isLo.map((value) => value / scale),
    hi: isHi.map((value) => value / scale),
    mid: rawMid.map((value) => value / scale),
    scale,
  };
}
