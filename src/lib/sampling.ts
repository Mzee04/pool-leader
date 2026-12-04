import type { Resolution, WindowId } from "./types";

const WINDOW_SECONDS: Record<WindowId, number> = {
  "1h": 3600,
  "6h": 21_600,
  "24h": 86_400,
};

export function windowSeconds(windowId: WindowId): number {
  return WINDOW_SECONDS[windowId];
}

export function isWindowId(value: string | undefined): value is WindowId {
  return value === "1h" || value === "6h" || value === "24h";
}

/**
 * `res=auto`: 1-second bars on a short window when the Analyst probe succeeded,
 * coarser second aggregates on longer windows so a live demo stays inside a
 * few requests per pool. Public fallback is always 1-minute.
 */
export function samplingFor(resolution: Resolution, windowId: WindowId): Resolution & { bars: number } {
  const seconds = WINDOW_SECONDS[windowId];
  if (resolution.source !== "coingecko" || resolution.timeframe !== "second") {
    const bars = Math.ceil(seconds / 60);
    return {
      source: "geckoterminal",
      timeframe: "minute",
      aggregate: 1,
      barSeconds: 60,
      label: "1m (Public Fallback)",
      probed: resolution.probed,
      bars,
    };
  }
  if (windowId === "1h") {
    return {
      ...resolution,
      timeframe: "second",
      aggregate: 1,
      barSeconds: 1,
      label: "1s (CoinGecko Analyst)",
      bars: 3600,
    };
  }
  if (windowId === "6h") {
    return {
      ...resolution,
      timeframe: "second",
      aggregate: 15,
      barSeconds: 15,
      label: "15s (CoinGecko Analyst)",
      bars: 1440,
    };
  }
  return {
    ...resolution,
    timeframe: "second",
    aggregate: 30,
    barSeconds: 30,
    label: "30s (CoinGecko Analyst)",
    bars: 2880,
  };
}

export function cacheControlFor(source: Resolution["source"]): string {
  // The edge cache is shared by every visitor and instance, so a longer TTL is the cheapest shared quota guard.
  // Analyst: 30s matches the server-side result cache; public feed: 60s.
  const fresh = source === "coingecko" ? 30 : 60;
  return `public, s-maxage=${fresh}, stale-while-revalidate=${source === "coingecko" ? 120 : 300}`;
}

/**
 * Vercel overwrites `Cache-Control` on dynamic serverless routes, which left
 * production responses as bare `public` and dropped `s-maxage`. Set the CDN
 * variants so the edge actually honours the TTL.
 */
export function cacheHeadersFor(source: Resolution["source"]): Record<string, string> {
  const value = cacheControlFor(source);
  return {
    "Cache-Control": value,
    "CDN-Cache-Control": value,
    "Vercel-CDN-Cache-Control": value,
  };
}
