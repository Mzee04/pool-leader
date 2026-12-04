import type { MapResponse } from "./types";

function cell(value: unknown): string {
  const text = value === null || value === undefined ? "" : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function num(value: number, digits = 6): string {
  return Number.isFinite(value) ? Number(value.toFixed(digits)).toString() : "";
}

/**
 * Venue table as CSV, preceded by `#` comment lines with the analysis parameters
 * so a downloaded file is self-describing.
 */
export function mapToCsv(map: MapResponse): string {
  const meta = map.meta;
  const lines: string[] = [];
  lines.push(`# Pool Leader export · Data by CoinGecko API`);
  lines.push(`# token,${cell(map.token.symbol)},${cell(map.token.mint)}`);
  if (meta) {
    lines.push(`# window,${meta.window}`);
    lines.push(`# resolution,${cell(meta.resolution.label)},bar_seconds=${meta.resolution.barSeconds}`);
    lines.push(`# analysed_utc,${new Date(meta.coverage.actualStart * 1000).toISOString()},${new Date(meta.coverage.actualEnd * 1000).toISOString()}`);
    lines.push(`# bars,${meta.nObs},vecm_lag=${meta.lags},orderings=${meta.nPerms}`);
    lines.push(`# status,${map.status ?? ""},mean_bound_width=${num(meta.boundWidth, 4)}`);
    lines.push(`# reference_pool,${meta.refAddress}`);
    if (meta.generatedAt) lines.push(`# generated_utc,${new Date(meta.generatedAt).toISOString()}`);
  }
  lines.push(
    [
      "rank",
      "venue",
      "dex",
      "pool_name",
      "pool_address",
      "quote",
      "is_mid",
      "is_lo",
      "is_hi",
      "is_mid_raw",
      "is_lo_raw",
      "is_hi_raw",
      "gg_cs",
      "lead_score",
      "activity",
      "liquidity_usd",
      "volume_24h_usd",
      "mean_abs_spread_bps",
    ].join(","),
  );
  for (const venue of map.venues.slice().sort((a, b) => a.rank - b.rank)) {
    lines.push(
      [
        venue.rank,
        cell(venue.shortLabel),
        cell(venue.dexLabel),
        cell(venue.name),
        venue.address,
        cell(venue.quoteSymbol ?? ""),
        num(venue.isMid),
        num(venue.isLo),
        num(venue.isHi),
        num(venue.isMidRaw),
        num(venue.isLoRaw ?? venue.isLo),
        num(venue.isHiRaw ?? venue.isHi),
        num(venue.ggCs),
        num(venue.leadScore),
        num(venue.activity, 4),
        num(venue.liquidityUsd, 2),
        num(venue.volume24hUsd, 2),
        meta && venue.address === meta.refAddress ? "ref" : num(venue.meanAbsSpreadBps, 3),
      ].join(","),
    );
  }
  return `${lines.join("\n")}\n`;
}

export function exportFileName(map: MapResponse, extension: "csv" | "json"): string {
  const stamp = map.meta?.coverage
    ? `${new Date(map.meta.coverage.actualEnd * 1000).toISOString().slice(0, 16).replace(/[-:]/g, "").replace("T", "-")}Z`
    : "latest";
  const symbol = map.token.symbol.replace(/[^A-Za-z0-9]+/g, "") || "token";
  return `pool-leader-${symbol}-${map.meta?.window ?? "window"}-${stamp}.${extension}`;
}
