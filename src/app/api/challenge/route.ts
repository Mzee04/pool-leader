import { NextResponse } from "next/server";
import { z } from "zod";

import { cachedChallenge, runChallenge } from "@/lib/challenge";
import { errorResponse } from "@/lib/http";
import { clientKey } from "@/lib/rate-limit";
import { SharedRateLimiter } from "@/lib/shared-limit";
import { SCHEMA_VERSION } from "@/lib/schema";
import { isSolanaMint } from "@/lib/tokens";

export const runtime = "nodejs";
export const maxDuration = 60;

const Query = z.object({
  token: z
    .string()
    .regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/, "Token must be a Solana mint address.")
    .refine(isSolanaMint, "Token must be a Solana mint address (32 bytes)."),
  fresh: z.enum(["0", "1"]).optional(),
});

/** A challenge reads roughly four Analyst pages per pool, so each client gets a few per ten minutes. */
const limiter = new SharedRateLimiter("challenge", 4, 10 * 60_000);

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const query = Query.parse({ token: url.searchParams.get("token") ?? "", fresh: url.searchParams.get("fresh") ?? undefined });
    const fresh = query.fresh === "1";
    const gate = !fresh && cachedChallenge(query.token, "1h") ? { ok: true, retryAfter: 0 } : await limiter.check(clientKey(request), Date.now());
    if (!gate.ok) {
      return NextResponse.json(
        { error: `Resolution Challenge limit reached. Try again in ${gate.retryAfter}s; finished runs are cached for ten minutes.` },
        { status: 429, headers: { "Retry-After": String(gate.retryAfter) } },
      );
    }
    const result = await runChallenge(query.token, "1h", undefined, { fresh });
    const versioned = url.searchParams.get("v") === String(SCHEMA_VERSION);
    const headers: Record<string, string> = result.available && !fresh && versioned
      ? {
          "Cache-Control": "public, s-maxage=300, stale-while-revalidate=300",
          "CDN-Cache-Control": "public, s-maxage=300, stale-while-revalidate=300",
          "Vercel-CDN-Cache-Control": "public, s-maxage=300, stale-while-revalidate=300",
        }
      : { "Cache-Control": "no-store" };
    return NextResponse.json(result, { headers });
  } catch (error) {
    return errorResponse(error);
  }
}
