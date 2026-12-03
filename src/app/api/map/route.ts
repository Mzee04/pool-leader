import { NextResponse } from "next/server";
import { z } from "zod";

import { errorResponse } from "@/lib/http";
import { buildMap } from "@/lib/map";
import { cacheControlFor, isWindowId } from "@/lib/sampling";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const Query = z.object({
  token: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/, "Token must be a Solana mint address."),
  window: z.enum(["1h", "6h", "24h"]).default("6h"),
  res: z.literal("auto").default("auto"),
});

export async function GET(request: Request) {
  try {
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
      headers: { "Cache-Control": cacheControlFor(source) },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
