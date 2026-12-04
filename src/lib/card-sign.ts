import { createHmac, timingSafeEqual } from "node:crypto";

import { isShareCard, type ShareCard } from "./card";

/**
 * Signs the card so /api/og only draws cards this server produced. The signing secret is derived from
 * server configuration and never leaves it; only the signature does.
 */
function secret(env: Record<string, string | undefined> = process.env): string {
  return env.SHARE_CARD_SECRET || env.COINGECKO_API_KEY || "pool-leader-share-card";
}

const MAX_PAYLOAD = 4000;

function sign(payload: string, key: string): string {
  return createHmac("sha256", key).update(`pool-leader-card:${payload}`).digest("base64url").slice(0, 32);
}

/** `card=<base64url json>&sig=<hmac>` for the PNG route. */
export function cardQuery(card: ShareCard, env?: Record<string, string | undefined>): string {
  const payload = Buffer.from(JSON.stringify(card), "utf8").toString("base64url");
  return `card=${payload}&sig=${sign(payload, secret(env))}`;
}

/** The card behind a signed query pair, or null when it is missing, oversized, tampered with or malformed. */
export function readCardQuery(
  payload: string | null,
  sig: string | null,
  env?: Record<string, string | undefined>,
): ShareCard | null {
  if (!payload || !sig || payload.length > MAX_PAYLOAD) return null;
  const expected = Buffer.from(sign(payload, secret(env)));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const card: unknown = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    return isShareCard(card) ? card : null;
  } catch {
    return null;
  }
}
