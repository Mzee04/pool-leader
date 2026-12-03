import { NextResponse } from "next/server";
import { z } from "zod";

import { getClient } from "@/lib/cg";
import { errorResponse } from "@/lib/http";
import { listPools } from "@/lib/map";
import { cacheControlFor } from "@/lib/sampling";
import { CURATED_TOKENS, isSolanaMint } from "@/lib/tokens";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const Query = z.object({
  mint: z
    .string()
    .regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/)
    .optional(),
});

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const query = Query.parse({
      mint: url.searchParams.get("mint") ?? undefined,
    });
    const client = getClient();

    if (!query.mint) {
      const resolution = await client.resolve();
      return NextResponse.json(
        { tokens: CURATED_TOKENS, resolution },
        { headers: { "Cache-Control": cacheControlFor(resolution.source) } },
      );
    }
    if (!isSolanaMint(query.mint)) {
      return NextResponse.json({ error: "Token must be a Solana mint address." }, { status: 400 });
    }
    const listed = await listPools(query.mint, client);
    return NextResponse.json(
      {
        token: listed.token,
        poolCount: listed.pools.length,
        eligible: !listed.gated,
        message: listed.message,
        resolution: listed.resolution,
      },
      { headers: { "Cache-Control": cacheControlFor(listed.resolution.source) } },
    );
  } catch (error) {
    return errorResponse(error);
  }
}
