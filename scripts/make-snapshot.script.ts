import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { it } from "vitest";

import { CoinGeckoClient } from "@/lib/cg";
import { computeChallenge } from "@/lib/challenge";
import { buildMap } from "@/lib/map";
import { isDemoSnapshot, type DemoSnapshot } from "@/lib/snapshot";
import { CURATED_TOKENS, findCurated } from "@/lib/tokens";
import type { WindowId } from "@/lib/types";

/**
 * Captures real responses from the app's own engine into public/demo/snapshot.json.
 *   SNAPSHOT_TOKEN          curated symbol or mint (default SOL)
 *   SNAPSHOT_WINDOW         1h | 6h | 24h for the map (default 6h)
 *   SNAPSHOT_CHALLENGE_AGO  hours back to take the Resolution Challenge hour from (default 0 = last hour)
 *   SNAPSHOT_CHALLENGE_END_TS  unix seconds: pin the challenge hour to end exactly there (overrides ..._AGO)
 * Needs COINGECKO_API_KEY (Analyst). The key is never written to the file.
 */
it("writes the demo snapshot", async () => {
  const token = findCurated(process.env.SNAPSHOT_TOKEN ?? "SOL") ?? CURATED_TOKENS[0]!;
  const windowId = (process.env.SNAPSHOT_WINDOW ?? "6h") as WindowId;
  const ago = Number(process.env.SNAPSHOT_CHALLENGE_AGO ?? "0");
  const client = new CoinGeckoClient();
  if (!client.hasKey()) throw new Error("COINGECKO_API_KEY is required to capture a snapshot.");

  const map = await buildMap(token.mint, windowId, client);
  const pinnedEnd = Number(process.env.SNAPSHOT_CHALLENGE_END_TS ?? "0");
  const at = pinnedEnd > 0 ? (pinnedEnd + 1) * 1000 : Date.now() - ago * 3_600_000;
  const challengeClient = new CoinGeckoClient({ now: () => at + (Date.now() - startedAt) });
  const startedAt = Date.now();
  const challenge = await computeChallenge(token.mint, "1h", challengeClient);

  const snapshot: DemoSnapshot = {
    version: 1,
    capturedAt: Date.now(),
    map,
    challenge: challenge.available ? challenge : null,
  };
  if (!isDemoSnapshot(snapshot)) throw new Error(`The live map for ${token.symbol} is not renderable (${map.reason ?? "gated"}).`);
  const out = path.resolve(__dirname, "../public/demo/snapshot.json");
  mkdirSync(path.dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(snapshot)}\n`);
  console.log(`snapshot ${token.symbol} ${windowId}: map ${map.status}, challenge ${snapshot.challenge ? "ok" : "unavailable"} -> ${out}`);
});
