import type { MapResponse } from "./types";

/**
 * The share card, as data. The page preview and the PNG both render exactly this object, so they cannot
 * disagree: the server builds it once from the result the page shows, signs it, and the PNG route draws
 * the signed copy instead of recomputing the analysis.
 */
export type ShareCard = {
  v: 1;
  symbol: string;
  /** One line under the symbol. */
  headline: string;
  resolution: string;
  rows: Array<{ rank: number; label: string; share: number }>;
  /** Pools beyond the rows shown, with their combined share, so the list always reaches ~100%. */
  more: { count: number; share: number } | null;
  /** Window, bars, orderings and the data end time, in one line. */
  params: string;
};

/** Pools listed one by one before the rest fold into "+N more". */
export const CARD_MAX_ROWS = 6;

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

/** "12-04 22:12 WAT (21:12 UTC)" for unix seconds. The card uses this one format everywhere. */
export function formatCardTime(ts: number): string {
  const utc = new Date(ts * 1000);
  if (Number.isNaN(utc.getTime())) return "—";
  const wat = new Date((ts + 3600) * 1000);
  const day = `${pad(wat.getUTCMonth() + 1)}-${pad(wat.getUTCDate())}`;
  return `${day} ${pad(wat.getUTCHours())}:${pad(wat.getUTCMinutes())} WAT (${pad(utc.getUTCHours())}:${pad(utc.getUTCMinutes())} UTC)`;
}

export function cardShare(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

export function buildShareCard(map: MapResponse | null, fallbackSymbol: string): ShareCard {
  const symbol = map?.token.symbol ?? fallbackSymbol;
  const meta = map?.meta;
  const ordered = (map?.venues ?? []).slice().sort((a, b) => a.rank - b.rank);
  const shown = ordered.length > CARD_MAX_ROWS ? ordered.slice(0, CARD_MAX_ROWS - 1) : ordered;
  const rest = ordered.slice(shown.length);
  const headline = !map
    ? "Tape unavailable"
    : map.gated
      ? "Needs two liquid Solana pools"
      : map.status === "leader"
        ? "One venue leads the price"
        : "Price discovery is contested";
  return {
    v: 1,
    symbol,
    headline,
    resolution: meta?.resolution.label ?? "CoinGecko",
    rows: shown.map((venue) => ({ rank: venue.rank, label: venue.shortLabel, share: venue.isMid })),
    more: rest.length ? { count: rest.length, share: rest.reduce((sum, venue) => sum + venue.isMid, 0) } : null,
    params: meta
      ? `${meta.window.toUpperCase()} · ${meta.nObs.toLocaleString("en-US")} bars · ${meta.nPerms} orderings · to ${formatCardTime(meta.coverage.actualEnd)}`
      : "",
  };
}

/** Narrowing for a card read back from a URL. */
export function isShareCard(value: unknown): value is ShareCard {
  if (!value || typeof value !== "object") return false;
  const card = value as Partial<ShareCard>;
  return (
    card.v === 1 &&
    typeof card.symbol === "string" &&
    typeof card.headline === "string" &&
    typeof card.resolution === "string" &&
    typeof card.params === "string" &&
    Array.isArray(card.rows) &&
    card.rows.length <= CARD_MAX_ROWS &&
    card.rows.every((row) => typeof row?.label === "string" && Number.isFinite(row?.share) && Number.isFinite(row?.rank)) &&
    (card.more === null || (typeof card.more === "object" && Number.isFinite(card.more.share) && Number.isFinite(card.more.count)))
  );
}
