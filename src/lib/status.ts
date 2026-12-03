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
