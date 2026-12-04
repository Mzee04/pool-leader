import type { ChallengeResponse } from "./challenge-types";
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
    typeof item.capturedAt === "number" &&
    Boolean(map && !map.gated && map.meta && map.series && map.pairwise && map.events && map.venues?.length)
  );
}
