export type ReplayEvent = {
  /** Index into the return array (price index is this + 1). */
  returnIndex: number;
  returnBps: number;
  /** First venue in column order among `leaders`. Only meaningful when `simultaneous` is false. */
  leader: number;
  /** Every venue that crossed the threshold on the earliest bar. */
  leaders: number[];
  /** True when two or more venues moved on the same bar, so the bar size cannot order them. */
  simultaneous: boolean;
  lagBars: Array<number | null>;
  /** Detection threshold in bp (40% of the trigger jump, signed in `direction`). */
  thresholdBps: number;
  /** +1 for an up-move, −1 for a down-move. */
  direction: 1 | -1;
  /** First price index of the replay window (inclusive). Price index = return index + 1 for the bar's close. */
  fromPrice: number;
  /** Last price index of the replay window (inclusive). */
  toPrice: number;
  /** Per venue, cumulative move in bp from `fromPrice` at each price index of the window. */
  path: number[][];
  /**
   * Per venue: `crossed` cleared the threshold in the window; `below_threshold` printed at least one trade
   * in the window but never cleared it; `no_trade` printed nothing in the window (forward-filled).
   * `missing_data` has no traded bar and at least one bar with no source record, so no-trade is not confirmed.
   * Without a traded mask, every non-crossing venue is `below_threshold`.
   */
  states: Array<"crossed" | "below_threshold" | "no_trade" | "missing_data">;
};

/** Share of the trigger jump a venue's own same-direction bar return must reach to count as "moved". */
export const MOVE_THRESHOLD_FRACTION = 0.4;

/**
 * Largest absolute venue returns, clustered so one jump is one event.
 * A venue "moved" at the first bar in the window whose signed return clears
 * 40% of the trigger jump. The earliest of those bars repriced first; when
 * several venues share that bar the order is unresolved at this resolution.
 */
export function whoMovedFirst(
  logP: number[][],
  topN = 6,
  windowBars = 6,
  traded?: boolean[][],
  observed?: boolean[][],
): ReplayEvent[] {
  const T = logP.length;
  const n = logP[0]?.length ?? 0;
  if (T < 3 || n < 2) return [];

  const returns: number[][] = [];
  for (let t = 1; t < T; t++) {
    const row = new Array<number>(n);
    for (let i = 0; i < n; i++) row[i] = logP[t][i] - logP[t - 1][i];
    returns.push(row);
  }

  const magnitude = returns.map((row) => Math.max(...row.map((value) => Math.abs(value))));
  const ranked = magnitude
    .map((value, index) => ({ index, value }))
    .sort((a, b) => b.value - a.value || a.index - b.index);

  const separation = windowBars + 1;
  const chosen: number[] = [];
  for (const item of ranked) {
    if (!(item.value > 0)) break;
    if (chosen.every((index) => Math.abs(index - item.index) >= separation)) chosen.push(item.index);
    if (chosen.length >= topN) break;
  }

  return chosen
    .sort((a, b) => a - b)
    .map((index) => {
      const row = returns[index]!;
      let trigger = 0;
      let triggerAbs = Math.abs(row[0] ?? 0);
      for (let i = 1; i < n; i++) {
        const abs = Math.abs(row[i] ?? 0);
        if (abs > triggerAbs) {
          triggerAbs = abs;
          trigger = i;
        }
      }
      const direction: 1 | -1 = (row[trigger] ?? 0) < 0 ? -1 : 1;
      const threshold = triggerAbs * MOVE_THRESHOLD_FRACTION;
      const from = Math.max(0, index - windowBars);
      const to = Math.min(returns.length - 1, index + windowBars);
      const passage = new Array<number | null>(n).fill(null);
      for (let venue = 0; venue < n; venue++) {
        for (let t = from; t <= to; t++) {
          const signed = (returns[t]![venue] ?? 0) * direction;
          if (signed >= threshold && threshold > 0) {
            passage[venue] = t;
            break;
          }
        }
      }
      const hits = passage.filter((value): value is number => value !== null);
      const first = hits.length ? Math.min(...hits) : index;
      const leaders = hits.length
        ? passage.flatMap((value, venue) => (value === first ? [venue] : []))
        : [trigger];
      const fromPrice = from;
      const toPrice = to + 1;
      const path = Array.from({ length: n }, (_, venue) => {
        const base = logP[fromPrice]![venue]!;
        const out: number[] = [];
        for (let p = fromPrice; p <= toPrice; p++) out.push((logP[p]![venue]! - base) * 1e4);
        return out;
      });
      const states = passage.map((value, venue) => {
        if (value !== null) return "crossed" as const;
        if (!traded) return "below_threshold" as const;
        // Return t ends at price index t + 1, so the window's bars are price indexes from+1..to+1.
        let missing = false;
        for (let p = fromPrice + 1; p <= toPrice; p++) {
          if (traded[p]?.[venue]) return "below_threshold" as const;
          if (observed && observed[p]?.[venue] === false) missing = true;
        }
        return missing ? ("missing_data" as const) : ("no_trade" as const);
      });
      return {
        returnIndex: index,
        returnBps: (row[trigger] ?? 0) * 1e4,
        leader: leaders[0]!,
        leaders,
        simultaneous: leaders.length > 1,
        lagBars: passage.map((value) => (value === null ? null : value - first)),
        thresholdBps: threshold * 1e4,
        direction,
        fromPrice,
        toPrice,
        path,
        states,
      };
    });
}
