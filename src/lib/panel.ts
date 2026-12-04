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
  dropped: DroppedColumn[];
};

/**
 * Align pool closes onto one grid and forward-fill holes the way proto/leadlag.py does.
 * Drops a pool when its first grid point is empty or when traded volume covers
 * less than `minActive` of the bars.
 */
export function buildPanel(
  series: CandlePoint[][],
  barSeconds: number,
  minActive = 0.5,
): BuiltPanel {
  const maps = series.map((candles) => {
    const byTs = new Map<number, CandlePoint>();
    for (const candle of candles) {
      if (!Number.isFinite(candle.ts)) continue;
      byTs.set(candle.ts, candle);
    }
    return byTs;
  });

  const ranges = maps.map((byTs) => {
    const keys = [...byTs.keys()];
    if (!keys.length) return null;
    const min = Math.min(...keys);
    const max = Math.max(...keys);
    return { min, max, phase: min % barSeconds };
  });
  const known = ranges.filter((range): range is { min: number; max: number; phase: number } => range !== null);
  if (!known.length) return { ts: [], logP: [], keep: [], activity: [], dropped: series.map((_, index) => ({ index, reason: "no_candles" as const })) };
  const phase = known[0]!.phase;
  let start = Math.max(...known.map((range) => range.min));
  const end = Math.min(...known.map((range) => range.max));
  const remainder = ((start - phase) % barSeconds + barSeconds) % barSeconds;
  if (remainder !== 0) start += barSeconds - remainder;
  if (end < start) return { ts: [], logP: [], keep: [], activity: [], dropped: series.map((_, index) => ({ index, reason: "no_candles" as const })) };

  const ts: number[] = [];
  for (let t = start; t <= end; t += barSeconds) ts.push(t);

  const columns: number[][] = [];
  const activity: number[] = [];
  const keep: number[] = [];
  const dropped: DroppedColumn[] = [];

  maps.forEach((byTs, index) => {
    const closes = ts.map((t) => {
      const row = byTs.get(t);
      return row && row.close > 0 && Number.isFinite(row.close) ? row.close : Number.NaN;
    });
    const volumes = ts.map((t) => {
      const volume = byTs.get(t)?.volume ?? 0;
      return Number.isFinite(volume) ? volume : 0;
    });
    if (closes.every((close) => Number.isNaN(close))) {
      dropped.push({ index, reason: "no_candles" });
      return;
    }
    let last = -1;
    for (let i = 0; i < closes.length; i++) {
      if (!Number.isNaN(closes[i]!)) last = i;
      else if (last >= 0) closes[i] = closes[last]!;
    }
    if (Number.isNaN(closes[0]!)) {
      dropped.push({ index, reason: "missing_open" });
      return;
    }
    const active = volumes.filter((volume) => volume > 0).length / volumes.length;
    if (active < minActive) {
      dropped.push({ index, reason: "sparse_activity" });
      return;
    }
    columns.push(closes.map((close) => Math.log(close)));
    activity.push(active);
    keep.push(index);
  });

  const logP = ts.map((_, t) => columns.map((column) => column[t]!));
  return { ts, logP, keep, activity, dropped };
}
