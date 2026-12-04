import { NextResponse } from "next/server";
import { z } from "zod";

import { cachedChallenge, runChallenge } from "@/lib/challenge";
import { errorResponse } from "@/lib/http";
import { clientKey, RateLimiter } from "@/lib/rate-limit";
import { isSolanaMint } from "@/lib/tokens";

export const runtime = "nodejs";
export const maxDuration = 60;

const Query = z.object({
  token: z
    .string()
    .regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/, "Token must be a Solana mint address.")
    .refine(isSolanaMint, "Token must be a Solana mint address (32 bytes)."),
});

/** A challenge reads roughly four Analyst pages per pool, so each client gets a few per ten minutes. */
const limiter = new RateLimiter(4, 10 * 60_000);

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const query = Query.parse({ token: url.searchParams.get("token") ?? "" });
    const gate = cachedChallenge(query.token, "1h") ? { ok: true, retryAfter: 0 } : limiter.check(clientKey(request), Date.now());
    if (!gate.ok) {
      return NextResponse.json(
        { error: `Resolution Challenge limit reached. Try again in ${gate.retryAfter}s; finished runs are cached for ten minutes.` },
        { status: 429, headers: { "Retry-After": String(gate.retryAfter) } },
      );
    }
    const result = await runChallenge(query.token, "1h");
    const headers: Record<string, string> = result.available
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
