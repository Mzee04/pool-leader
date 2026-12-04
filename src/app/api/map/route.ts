import { NextResponse } from "next/server";
import { z } from "zod";

import { errorResponse } from "@/lib/http";
import { buildMap } from "@/lib/map";
import { clientKey } from "@/lib/rate-limit";
import { SharedRateLimiter } from "@/lib/shared-limit";
import { isSolanaMint } from "@/lib/tokens";
import { cacheHeadersFor, isWindowId } from "@/lib/sampling";

export const runtime = "nodejs";
export const maxDuration = 60;

const Query = z.object({
  token: z
    .string()
    .regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/, "Token must be a Solana mint address.")
    .refine(isSolanaMint, "Token must be a Solana mint address (32 bytes)."),
  window: z.enum(["1h", "6h", "24h"]).default("6h"),
  res: z.literal("auto").default("auto"),
});

/** Analyses are cached server-side and at the CDN; this only stops one client hammering cold keys. */
const limiter = new SharedRateLimiter("map", 30, 60_000);

export async function GET(request: Request) {
  try {
    const gate = await limiter.check(clientKey(request), Date.now());
    if (!gate.ok) {
      return NextResponse.json(
        { error: `Too many analyses from this connection. Try again in ${gate.retryAfter}s.` },
        { status: 429, headers: { "Retry-After": String(gate.retryAfter) } },
      );
    }
    const url = new URL(request.url);
    const rawWindow = url.searchParams.get("window") ?? undefined;
    const query = Query.parse({
      token: url.searchParams.get("token") ?? "",
      window: isWindowId(rawWindow) ? rawWindow : "6h",
      res: "auto",
    });
    const map = await buildMap(query.token, query.window);
    const source = map.meta?.resolution.source ?? "geckoterminal";
    return NextResponse.json(map, {
      headers: cacheHeadersFor(source),
    });
  } catch (error) {
    return errorResponse(error);
  }
}
