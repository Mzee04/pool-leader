export type CandlePoint = { ts: number; close: number; volume: number };

export type DropReason = "no_candles" | "missing_open" | "sparse_activity";

export type DroppedColumn = {
  index: number;
  reason: DropReason;
};

export type BuiltPanel = {
  ts: number[];
  /** T × n log prices, column order matches `keep`. */
  logP: number[][];
  keep: number[];
  activity: number[];
  /** T × n, true where the pool printed volume on that bar (false = forward-filled, stale close). */
  traded: boolean[][];
  /**
   * T × n, true where the source returned a candle record for that bar. A record with zero volume is a
   * confirmed idle bar; no record at all is missing data, which may be delayed indexing rather than no trade.
   */
  observed: boolean[][];
  dropped: DroppedColumn[];
};

export type PanelBounds = {
  /** Open time of the first bar in the requested window (inclusive). */
  startTs: number;
  /** Open time of the last closed bar in the requested window (inclusive). */
  endTs: number;
};

const EMPTY = (series: unknown[]): BuiltPanel => ({
  ts: [],
  logP: [],
  keep: [],
  activity: [],
  traded: [],
  observed: [],
  dropped: series.map((_, index) => ({ index, reason: "no_candles" as const })),
});

function snapUp(value: number, phase: number, bar: number): number {
  const remainder = (((value - phase) % bar) + bar) % bar;
  return remainder === 0 ? value : value + bar - remainder;
}

function snapDown(value: number, phase: number, bar: number): number {
  const remainder = (((value - phase) % bar) + bar) % bar;
  return value - remainder;
}

/**
 * Align pool closes onto one grid and forward-fill holes the way proto/leadlag.py does.
 *
 * 1. Candles outside `bounds` are discarded, so nothing beyond the requested
 *    window (or the unfinished current bar) reaches the model.
 * 2. Each pool's activity is judged over the whole requested window, before
 *    any overlap is taken. A pool that traded on fewer than `minActive` of the
 *    window's bars is dropped first.
 * 3. The common overlap (latest first bar → window end, tail forward-filled) is then computed from the surviving pools only, so a
 *    dropped, short-lived pool can no longer shrink the sample of healthy ones.
 *    Survivors are re-checked on that overlap and the loop repeats until stable.
 */
export function buildPanel(
  series: CandlePoint[][],
  barSeconds: number,
  minActive = 0.5,
  bounds?: PanelBounds,
): BuiltPanel {
  const maps = series.map((candles) => {
    const byTs = new Map<number, CandlePoint>();
    for (const candle of candles) {
      if (!Number.isFinite(candle.ts)) continue;
      if (bounds && (candle.ts < bounds.startTs || candle.ts > bounds.endTs)) continue;
      byTs.set(candle.ts, candle);
    }
    return byTs;
  });

  const dropped: DroppedColumn[] = [];
  const ranges = maps.map((byTs) => {
    const keys = [...byTs.keys()];
    if (!keys.length) return null;
    return { min: Math.min(...keys), max: Math.max(...keys) };
  });
  let alive: number[] = [];
  ranges.forEach((range, index) => {
    if (!range) dropped.push({ index, reason: "no_candles" });
    else alive.push(index);
  });
  if (!alive.length) return EMPTY(series);

  const phase = bounds ? bounds.startTs % barSeconds : ranges[alive[0]!]!.min % barSeconds;
  const windowStart = bounds ? snapUp(bounds.startTs, phase, barSeconds) : Math.min(...alive.map((i) => ranges[i]!.min));
  const windowEnd = bounds ? snapDown(bounds.endTs, phase, barSeconds) : Math.max(...alive.map((i) => ranges[i]!.max));
  const windowBars = Math.max(1, Math.floor((windowEnd - windowStart) / barSeconds) + 1);

  // Step 2: activity over the full requested window. Missing bars count as idle.
  alive = alive.filter((index) => {
    let active = 0;
    for (const [ts, candle] of maps[index]!) {
      if (ts < windowStart || ts > windowEnd) continue;
      if ((ts - phase) % barSeconds !== 0) continue;
      if (Number.isFinite(candle.volume) && candle.volume > 0) active++;
    }
    if (active / windowBars < minActive) {
      dropped.push({ index, reason: "sparse_activity" });
      return false;
    }
    return true;
  });

  // Step 3: overlap of survivors, re-checked until no pool drops.
  for (;;) {
    if (!alive.length) return { ...EMPTY([]), dropped: dropped.sort((a, b) => a.index - b.index) };
    const start = snapUp(Math.max(...alive.map((i) => ranges[i]!.min)), phase, barSeconds);
    // Inside a requested window a pool's last closes are carried forward to the
    // window end (no print yet means no trade), so one lagging index does not
    // trim every pool. Without bounds the overlap ends at the earliest last bar.
    const end = bounds ? windowEnd : Math.min(...alive.map((i) => ranges[i]!.max));
    if (end < start) {
      alive.forEach((index) => dropped.push({ index, reason: "no_candles" }));
      return { ...EMPTY([]), dropped: dropped.sort((a, b) => a.index - b.index) };
    }
    const ts: number[] = [];
    for (let t = start; t <= end; t += barSeconds) ts.push(t);

    const columns: number[][] = [];
    const tradedColumns: boolean[][] = [];
    const observedColumns: boolean[][] = [];
    const activity: number[] = [];
    const keep: number[] = [];
    const round: DroppedColumn[] = [];

    for (const index of alive) {
      const byTs = maps[index]!;
      const closes = ts.map((t) => {
        const row = byTs.get(t);
        return row && row.close > 0 && Number.isFinite(row.close) ? row.close : Number.NaN;
      });
      if (Number.isNaN(closes[0]!)) {
        // Seed from the latest valid close at or before the overlap start.
        let seedTs = -Infinity;
        let seed = Number.NaN;
        for (const [t, row] of byTs) {
          if (t <= start && t > seedTs && row.close > 0 && Number.isFinite(row.close)) {
            seedTs = t;
            seed = row.close;
          }
        }
        closes[0] = seed;
      }
      if (Number.isNaN(closes[0]!)) {
        round.push({ index, reason: "missing_open" });
        continue;
      }
      for (let i = 1; i < closes.length; i++) {
        if (Number.isNaN(closes[i]!)) closes[i] = closes[i - 1]!;
      }
      const volumes = ts.map((t) => {
        const volume = byTs.get(t)?.volume ?? 0;
        return Number.isFinite(volume) ? volume : 0;
      });
      const active = volumes.filter((volume) => volume > 0).length / volumes.length;
      if (active < minActive) {
        round.push({ index, reason: "sparse_activity" });
        continue;
      }
      columns.push(closes.map((close) => Math.log(close)));
      tradedColumns.push(volumes.map((volume) => volume > 0));
      observedColumns.push(ts.map((t) => byTs.has(t)));
      activity.push(active);
      keep.push(index);
    }

    if (round.length) {
      dropped.push(...round);
      const gone = new Set(round.map((item) => item.index));
      alive = alive.filter((index) => !gone.has(index));
      continue;
    }

    const logP = ts.map((_, t) => columns.map((column) => column[t]!));
    const traded = ts.map((_, t) => tradedColumns.map((column) => column[t]!));
    const observed = ts.map((_, t) => observedColumns.map((column) => column[t]!));
    return { ts, logP, keep, activity, traded, observed, dropped: dropped.sort((a, b) => a.index - b.index) };
  }
}
