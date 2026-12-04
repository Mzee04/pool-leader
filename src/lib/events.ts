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
};

/**
 * Largest absolute venue returns, clustered so one jump is one event.
 * A venue "moved" at the first bar in the window whose signed return clears
 * 40% of the trigger jump. The earliest of those bars repriced first; when
 * several venues share that bar the order is unresolved at this resolution.
 */
export function whoMovedFirst(logP: number[][], topN = 6, windowBars = 6): ReplayEvent[] {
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
      const direction = Math.sign(row[trigger] ?? 0) || 1;
      const threshold = triggerAbs * 0.4;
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
      return {
        returnIndex: index,
        returnBps: (row[trigger] ?? 0) * 1e4,
        leader: leaders[0]!,
        leaders,
        simultaneous: leaders.length > 1,
        lagBars: passage.map((value) => (value === null ? null : value - first)),
      };
    });
}
