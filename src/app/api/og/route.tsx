import { ImageResponse } from "next/og";

import { buildShareCard, cardShare } from "@/lib/card";
import { readCardQuery } from "@/lib/card-sign";
import { buildMap } from "@/lib/map";
import { isWindowId } from "@/lib/sampling";
import { CURATED_TOKENS, curatedByMint, isSolanaMint } from "@/lib/tokens";
import { logSafe } from "@/lib/http";
import type { MapResponse } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  const url = new URL(request.url);
  const requested = url.searchParams.get("token") ?? "";
  const mint = isSolanaMint(requested) ? requested : CURATED_TOKENS[0]!.mint;
  const rawWindow = url.searchParams.get("window") ?? undefined;
  const windowId = isWindowId(rawWindow) ? rawWindow : "6h";

  // The share dialog passes the card it shows, signed by this server, so the PNG is drawn from the exact
  // result on the page. Link previews have no card, so they build one from the (cached) analysis.
  let card = readCardQuery(url.searchParams.get("card"), url.searchParams.get("sig"));
  if (!card) {
    let map: MapResponse | null = null;
    try {
      map = await buildMap(mint, windowId);
    } catch (error) {
      // Server log only. The message is redacted the same way the JSON routes redact it.
      console.error("[og] buildMap failed", { mint, windowId, error: logSafe(error) });
    }
    card = map?.share?.card ?? buildShareCard(map, curatedByMint(mint)?.symbol ?? mint.slice(0, 4).toUpperCase());
    if (!map?.venues.length) card = { ...card, params: map?.message ?? card.params };
  }

  // Seven or more lines (pools plus "+N more") get a slightly tighter type size so the footer never collides.
  const dense = card.rows.length + (card.more ? 1 : 0) > 5;
  const rowSize = dense ? 27 : 32;

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          background: "#121410",
          color: "#e7e1d1",
          padding: "56px 64px",
          fontFamily: "Georgia, serif",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
          <div style={{ display: "flex", fontSize: 22, letterSpacing: 4, color: "#d6ff4a" }}>POOL LEADER</div>
          <div style={{ display: "flex", fontSize: 22, color: "#a39e90" }}>{card.resolution}</div>
        </div>
        <div style={{ display: "flex", fontSize: 84, lineHeight: 1, marginTop: 28 }}>{card.symbol}</div>
        <div style={{ display: "flex", fontSize: 28, color: "#a39e90", marginTop: 8 }}>{card.headline}</div>
        <div style={{ display: "flex", flexDirection: "column", marginTop: dense ? 24 : 36, gap: dense ? 8 : 14 }}>
          {card.rows.map((row) => (
            <div key={`${row.rank}-${row.label}`} style={{ display: "flex", justifyContent: "space-between", fontSize: rowSize }}>
              <div style={{ display: "flex" }}>
                {String(row.rank).padStart(2, "0")}  {row.label}
              </div>
              <div style={{ display: "flex", color: "#d6ff4a" }}>{cardShare(row.share)}</div>
            </div>
          ))}
          {card.more ? (
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: dense ? 24 : 28, color: "#a39e90" }}>
              <div style={{ display: "flex" }}>+{card.more.count} more</div>
              <div style={{ display: "flex" }}>{cardShare(card.more.share)}</div>
            </div>
          ) : null}
          {!card.rows.length ? (
            <div style={{ display: "flex", fontSize: 28, color: "#a39e90" }}>
              Hasbrouck information share across Solana DEX pools.
            </div>
          ) : null}
        </div>
        <div style={{ display: "flex", marginTop: "auto", fontSize: 22, color: "#a39e90" }}>
          {card.params ? `${card.params} · ` : ""}Data by CoinGecko API
        </div>
      </div>
    ),
    {
      width: 1200,
      height: 630,
      headers: {
        "Cache-Control": "public, s-maxage=120, stale-while-revalidate=600",
      },
    },
  );
}
