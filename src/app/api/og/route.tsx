import { ImageResponse } from "next/og";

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

  let map: MapResponse | null = null;
  let failure: string | null = null;
  try {
    map = await buildMap(mint, windowId);
  } catch (error) {
    failure = "Tape unavailable";
    // Server log only. The message is redacted the same way the JSON routes redact it.
    console.error("[og] buildMap failed", { mint, windowId, error: logSafe(error) });
  }

  const symbol = map?.token.symbol ?? curatedByMint(mint)?.symbol ?? mint.slice(0, 4).toUpperCase();
  const venues = (map?.venues ?? []).slice().sort((a, b) => a.rank - b.rank).slice(0, 4);
  const status = map?.status;
  const resolution = map?.meta?.resolution.label ?? "CoinGecko";
  const meta = map?.meta;
  const params = meta
    ? `${meta.window.toUpperCase()} · ${meta.nObs.toLocaleString("en-US")} bars · ${meta.nPerms} orderings · to ${new Date(meta.coverage.actualEnd * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC`
    : "";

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
          <div style={{ display: "flex", fontSize: 22, color: "#a39e90" }}>{resolution}</div>
        </div>
        <div style={{ display: "flex", fontSize: 84, lineHeight: 1, marginTop: 28 }}>{symbol}</div>
        <div style={{ display: "flex", fontSize: 28, color: "#a39e90", marginTop: 8 }}>
          {failure
            ? failure
            : map?.gated
              ? "Needs two liquid Solana pools"
              : status === "leader"
                ? "One venue leads the price"
                : "Price discovery is contested"}
        </div>
        <div style={{ display: "flex", flexDirection: "column", marginTop: 36, gap: 14 }}>
          {venues.map((venue) => (
            <div key={venue.address} style={{ display: "flex", justifyContent: "space-between", fontSize: 32 }}>
              <div style={{ display: "flex" }}>
                {String(venue.rank).padStart(2, "0")}  {venue.shortLabel}
              </div>
              <div style={{ display: "flex", color: "#d6ff4a" }}>{(venue.isMid * 100).toFixed(1)}%</div>
            </div>
          ))}
          {!venues.length ? (
            <div style={{ display: "flex", fontSize: 28, color: "#a39e90" }}>
              {map?.message ?? "Hasbrouck information share across Solana DEX pools."}
            </div>
          ) : null}
        </div>
        <div style={{ display: "flex", marginTop: "auto", fontSize: 22, color: "#a39e90" }}>
          {params ? `${params} · ` : ""}Data by CoinGecko API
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
