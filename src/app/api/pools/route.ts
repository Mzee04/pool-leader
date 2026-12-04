import { NextResponse } from "next/server";
import { z } from "zod";

import { errorResponse } from "@/lib/http";
import { listPools } from "@/lib/map";
import { cacheHeadersFor } from "@/lib/sampling";
import { SCHEMA_VERSION } from "@/lib/schema";
import { isSolanaMint } from "@/lib/tokens";

export const runtime = "nodejs";
export const maxDuration = 60;

const Query = z.object({
  token: z
    .string()
    .regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/, "Token must be a Solana mint address.")
    .refine(isSolanaMint, "Token must be a Solana mint address (32 bytes)."),
});

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const query = Query.parse({ token: url.searchParams.get("token") ?? "" });
    const listed = await listPools(query.token);
    const versioned = url.searchParams.get("v") === String(SCHEMA_VERSION);
    return NextResponse.json(listed, {
      headers: versioned ? cacheHeadersFor(listed.resolution.source) : { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
