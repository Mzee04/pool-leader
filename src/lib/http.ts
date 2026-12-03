import { NextResponse } from "next/server";
import { ZodError } from "zod";

import { CgHttpError } from "./cg";

export function errorResponse(error: unknown): NextResponse {
  if (error instanceof ZodError) {
    return NextResponse.json({ error: "Check the token mint and window." }, { status: 400 });
  }
  const raw = error instanceof Error ? error.message : "Unexpected error";
  const leaked = /x-cg-pro-api-key|api[_-]?key|bearer /i.test(raw);
  const message = leaked
    ? "The upstream request was refused. Confirm COINGECKO_API_KEY on the server, or leave it unset to use the public fallback."
    : raw.slice(0, 300);
  if (error instanceof CgHttpError && (error.status === 429 || error.status === 503)) {
    return NextResponse.json({ error: message }, { status: 503, headers: { "Retry-After": "5" } });
  }
  const status = /mint address/i.test(raw) || /check the token/i.test(message) ? 400 : 502;
  return NextResponse.json({ error: message }, { status });
}
