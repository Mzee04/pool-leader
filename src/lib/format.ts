export function formatUsd(value: number): string {
  if (!Number.isFinite(value)) return "—";
  const abs = Math.abs(value);
  const sign = value < 0 ? "−" : "";
  if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${sign}$${(abs / 1e3).toFixed(1)}k`;
  return `${sign}$${abs.toFixed(0)}`;
}

export function formatShare(value: number): string {
  if (!Number.isFinite(value)) return "—";
  return `${(value * 100).toFixed(1)}%`;
}

export function formatSigned(value: number, digits = 2): string {
  if (!Number.isFinite(value)) return "—";
  const sign = value > 0 ? "+" : value < 0 ? "−" : "";
  return `${sign}${Math.abs(value).toFixed(digits)}`;
}

export function formatLag(seconds: number): string {
  if (!Number.isFinite(seconds)) return "—";
  const sign = seconds > 0 ? "+" : seconds < 0 ? "−" : "";
  const abs = Math.abs(seconds);
  if (abs === 0) return "0s";
  if (abs < 90) return `${sign}${trimNumber(abs)}s`;
  const minutes = abs / 60;
  if (minutes < 90) return `${sign}${trimNumber(minutes)}m`;
  return `${sign}${trimNumber(minutes / 60)}h`;
}

function trimNumber(value: number): string {
  const digits = value >= 10 ? 0 : 1;
  const text = value.toFixed(digits);
  return text.endsWith(".0") ? text.slice(0, -2) : text;
}

export function formatTs(ts: number): string {
  const date = new Date(ts * 1000);
  if (Number.isNaN(date.getTime())) return "—";
  const day = date.toISOString().slice(5, 10);
  const time = date.toISOString().slice(11, 19);
  return `${day} ${time} UTC`;
}

export function shortAddress(address: string): string {
  return address.slice(0, 4);
}

/** "Analysed 12-04 11:00:00 UTC → 12-04 17:00:00 UTC · 360/360 bars (100%)". */
export function formatCoverage(coverage: {
  actualStart: number;
  actualEnd: number;
  bars: number;
  expectedBars: number;
  fraction: number;
}): string {
  const pct = `${(coverage.fraction * 100).toFixed(coverage.fraction >= 0.995 ? 0 : 1)}%`;
  if (coverage.bars <= 0 || coverage.actualEnd <= coverage.actualStart) {
    return `No usable candles came back for this window (0 of ${coverage.expectedBars.toLocaleString()} expected bars)`;
  }
  return `Analysed ${formatTs(coverage.actualStart)} → ${formatTs(coverage.actualEnd)} · ${coverage.bars.toLocaleString()}/${coverage.expectedBars.toLocaleString()} bars (${pct})`;
}

/**
 * Coverage line for a window the analysis refused to run on. It says what the feed returned and why that was not
 * enough, so "1,440/1,440 bars (100%)" is never read as a successful analysis.
 */
export function formatGatedCoverage(
  coverage: { actualStart: number; actualEnd: number; bars: number; expectedBars: number; fraction: number },
  reason?: string,
): string {
  if (coverage.bars <= 0 || coverage.actualEnd <= coverage.actualStart) return formatCoverage(coverage);
  const received = `Candles received for ${formatTs(coverage.actualStart)} → ${formatTs(coverage.actualEnd)}: ${coverage.bars.toLocaleString()} of ${coverage.expectedBars.toLocaleString()} bars`;
  if (reason === "inactive") return `${received}, but too few pools traded on overlapping bars to run the analysis`;
  if (reason === "short_sample") return `${received}, but the overlapping sample is too short to run the analysis`;
  return `${received}; the analysis did not run on them`;
}

/** "12-04 20:52:10 WAT" (UTC+1, West Africa Time) for a unix-seconds timestamp. */
export function formatTsWat(ts: number): string {
  const date = new Date((ts + 3600) * 1000);
  if (Number.isNaN(date.getTime())) return "—";
  return `${date.toISOString().slice(5, 10)} ${date.toISOString().slice(11, 19)} WAT`;
}

/** Collapses identical labels, marking repeats: ["A", "B", "A"] -> ["A (×2)", "B"]. Keeps first-seen order. */
export function dedupeLabels(labels: string[]): string[] {
  const counts = new Map<string, number>();
  for (const label of labels) counts.set(label, (counts.get(label) ?? 0) + 1);
  return [...counts.entries()].map(([label, count]) => (count > 1 ? `${label} (×${count})` : label));
}

/** "42s ago", "7m ago", "3h ago" for an elapsed number of milliseconds. */
export function formatAgo(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 90) return `${seconds}s ago`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 90) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours}h ago` : `${Math.round(hours / 24)}d ago`;
}

/** Reminder shown beside the challenge button when the page's window is not the hour the challenge always uses. */
export function challengeWindowNote(windowId: string): string | null {
  if (windowId === "1h") return null;
  return `The challenge always uses the latest finished hour of 1-second candles, whatever window is selected (${windowId.toUpperCase()} here). It does not re-run the ${windowId.toUpperCase()} analysis above.`;
}
