import type { ChallengeResponse } from "./challenge-types";
import { SCHEMA_VERSION } from "./schema";
import type { MapResponse } from "./types";

/**
 * A saved copy of two real responses from this app's own API, captured at `capturedAt`.
 * The UI falls back to it, clearly labelled, when the live feed cannot answer.
 */
export type DemoSnapshot = {
  version: 1;
  /** Unix ms when both responses were captured from the live API. */
  capturedAt: number;
  map: MapResponse;
  /** The Resolution Challenge for the same token, or null if it was not captured. */
  challenge: Extract<ChallengeResponse, { available: true }> | null;
};

export const SNAPSHOT_PATH = "/demo/snapshot.json";

/** True when a parsed JSON value has the shape the UI needs to render it. */
export function isDemoSnapshot(value: unknown): value is DemoSnapshot {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<DemoSnapshot>;
  const map = item.map as MapResponse | undefined;
  return (
    item.version === 1 &&
    map?.schemaVersion === SCHEMA_VERSION &&
    (item.challenge === null || item.challenge?.schemaVersion === SCHEMA_VERSION) &&
    typeof item.capturedAt === "number" &&
    Boolean(map && !map.gated && map.meta && map.series && map.pairwise && map.events && map.venues?.length)
  );
}

/**
 * Plain sentence for the fallback banner: says what was asked for, what is shown instead, and when it was captured
 * (WAT and UTC), so a saved SOL 6H run is never mistaken for the pair the visitor requested.
 */
export function snapshotBannerText(args: {
  requested: { symbol: string; window: string };
  shown: { symbol: string; window: string };
  capturedWat: string;
  capturedUtc: string;
  age: string;
}): string {
  const asked = `${args.requested.symbol} (${args.requested.window.toUpperCase()})`;
  const shown = `${args.shown.symbol} (${args.shown.window.toUpperCase()})`;
  const same = args.requested.symbol === args.shown.symbol && args.requested.window === args.shown.window;
  const lead = same
    ? `The live analysis for ${asked} is not available right now, so this is a saved run of the same pair.`
    : `You asked for ${asked}, but the live analysis is not available right now. This page is showing ${shown} instead, not ${asked}.`;
  return `${lead} It was captured ${args.capturedWat} (${args.capturedUtc}, ${args.age}). Nothing below is current. Data by CoinGecko API.`;
}
