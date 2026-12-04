/**
 * Version of the analysis payloads (map and challenge). Bump it whenever the meaning of a field changes.
 * 3: bounds normalised with the headline share; pool display names disambiguated across the whole token.
 * 4: map responses carry the share card and its signed query.
 * The version is part of every server cache key and of the request URL, and the client refuses any
 * response that does not carry it, so an old cached or persisted result can never be rendered.
 */
export const SCHEMA_VERSION = 4;

/** True for a payload that was produced by the current schema. */
export function isCurrentSchema(value: unknown): boolean {
  return Boolean(value) && typeof value === "object" && (value as { schemaVersion?: unknown }).schemaVersion === SCHEMA_VERSION;
}
