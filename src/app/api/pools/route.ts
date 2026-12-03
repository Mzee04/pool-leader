import { NextResponse } from "next/server";
import { z } from "zod";

import { errorResponse } from "@/lib/http";
import { listPools } from "@/lib/map";
import { cacheControlFor } from "@/lib/sampling";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const Query = z.object({
  token: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/, "Token must be a Solana mint address."),
});

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const query = Query.parse({ token: url.searchParams.get("token") ?? "" });
    const listed = await listPools(query.token);
    return NextResponse.json(listed, {
      headers: { "Cache-Control": cacheControlFor(listed.resolution.source) },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
