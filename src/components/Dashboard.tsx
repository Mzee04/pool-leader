"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";

import { Diagnostics } from "@/components/Diagnostics";
import { EventReplay } from "@/components/EventReplay";
import { Insight } from "@/components/Insight";
import { ResolutionChallenge } from "@/components/ResolutionChallenge";
import { Heatmap } from "@/components/Heatmap";
import { PriceSpread } from "@/components/PriceSpread";
import { Scoreboard } from "@/components/Scoreboard";
import { ShareModal } from "@/components/ShareModal";
import { CURATED_TOKENS, curatedByMint, findCurated, isSolanaMint } from "@/lib/tokens";
import { isWindowId } from "@/lib/sampling";
import { exportFileName, mapToCsv } from "@/lib/export";
import { dedupeLabels, formatAgo, formatCoverage, formatGatedCoverage, formatTs, formatTsWat } from "@/lib/format";
import { isCurrentSchema, SCHEMA_VERSION } from "@/lib/schema";
import { isDemoSnapshot, SNAPSHOT_PATH, snapshotBannerText, type DemoSnapshot } from "@/lib/snapshot";
import type { MapResponse, PoolsResponse, Resolution, WindowId } from "@/lib/types";

const WINDOWS: WindowId[] = ["1h", "6h", "24h"];
/** An analysis older than this on screen is labelled stale. */
const STALE_AFTER_MS = 10 * 60_000;

function download(name: string, type: string, body: string) {
  const url = URL.createObjectURL(new Blob([body], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function ago(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 90) return `${seconds}s ago`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 90) return `${minutes}m ago`;
  return `${Math.round(minutes / 60)}h ago`;
}

export function Dashboard({ initialMint, initialWindow }: { initialMint?: string; initialWindow?: string }) {
  const [mint, setMint] = useState(initialMint && isSolanaMint(initialMint) ? initialMint : CURATED_TOKENS[0]!.mint);
  const [windowId, setWindowId] = useState<WindowId>(isWindowId(initialWindow) ? initialWindow : "6h");
  const [query, setQuery] = useState("");
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [liveMap, setMap] = useState<MapResponse | null>(null);
  const [snapshot, setSnapshot] = useState<DemoSnapshot | null>(null);
  const [preview, setPreview] = useState<PoolsResponse | null>(null);
  const [resolution, setResolution] = useState<Resolution | null>(null);
  const [phase, setPhase] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState<string | null>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [markerTs, setMarkerTs] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const bustNext = useRef(false);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`${SNAPSHOT_PATH}?v=${SCHEMA_VERSION}`, { signal: controller.signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((body: unknown) => {
        if (isDemoSnapshot(body)) setSnapshot(body);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/tokens", { signal: controller.signal })
      .then((response) => response.json())
      .then((body: { resolution?: Resolution }) => {
        if (body.resolution) setResolution(body.resolution);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const nextUrl = new URL(window.location.href);
    nextUrl.searchParams.set("token", mint);
    nextUrl.searchParams.set("window", windowId);
    window.history.replaceState(null, "", nextUrl);
    setPhase("loading");
    setError(null);
    setPreview(null);
    const pools = fetch(`/api/pools?token=${mint}&v=${SCHEMA_VERSION}`, { signal: controller.signal })
      .then(async (response) => {
        const body = (await response.json()) as PoolsResponse & { error?: string };
        if (!response.ok) throw new Error(body.error || "Could not list pools.");
        setPreview(body);
        if (body.resolution) setResolution(body.resolution);
      })
      .catch((reason: unknown) => {
        if (reason instanceof Error && reason.name === "AbortError") return;
      });

    // `v` keys every cache (browser, CDN) to the current payload schema. A response from an older schema, or one that is
    // already stale on arrival, is never shown: it is refetched once, past every cache, and an old one that still comes
    // back is an error rather than a result.
    const load = async (bust: boolean): Promise<MapResponse> => {
      const url = `/api/map?token=${mint}&window=${windowId}&res=auto&v=${SCHEMA_VERSION}${bust ? `&r=${Date.now()}` : ""}`;
      const response = await fetch(url, { signal: controller.signal, cache: bust ? "no-store" : "default" });
      const body = (await response.json()) as MapResponse & { error?: string };
      if (!response.ok) throw new Error(body.error || "Could not build the map.");
      return body;
    };
    const mapRequest = (async () => {
      let body = await load(bustNext.current);
      bustNext.current = false;
      const outdated = (candidate: MapResponse) =>
        !isCurrentSchema(candidate) ||
        (Boolean(candidate.meta?.generatedAt) && Date.now() - (candidate.meta?.generatedAt ?? 0) > STALE_AFTER_MS);
      if (outdated(body)) body = await load(true);
      if (!isCurrentSchema(body)) throw new Error("The server sent an out-of-date result. Reload the page.");
      return body;
    })()
      .then((body) => {
        setMap(body);
        setNow(Date.now());
        if (body.meta?.resolution) setResolution(body.meta.resolution);
        setPhase("ready");
      })
      .catch((reason: unknown) => {
        if (reason instanceof Error && reason.name === "AbortError") return;
        setPhase("error");
        setError(reason instanceof Error ? reason.message : "Could not build the map.");
      });

    void pools;
    void mapRequest;
    return () => controller.abort();
  }, [mint, windowId, attempt]);

  // When the live feed cannot answer (quota, outage, or the activity rule), a saved real run stands in, labelled.
  const liveFailed = phase === "error" || (phase === "ready" && Boolean(liveMap?.gated));
  const fromSnapshot = Boolean(liveFailed && snapshot);
  const map = fromSnapshot && snapshot ? snapshot.map : liveMap;
  const shown = fromSnapshot ? "ready" : phase;

  useEffect(() => {
    setMarkerTs(null);
  }, [map]);

  // A tab left open, or restored from the back/forward cache, must not keep showing an analysis that has gone stale.
  const liveGeneratedAt = liveMap?.meta?.generatedAt;
  const refreshIfStale = useCallback(() => {
    if (document.visibilityState === "hidden" || !liveGeneratedAt) return;
    if (Date.now() - liveGeneratedAt > STALE_AFTER_MS) {
      bustNext.current = true;
      setAttempt((current) => current + 1);
    }
  }, [liveGeneratedAt]);
  useEffect(() => {
    document.addEventListener("visibilitychange", refreshIfStale);
    window.addEventListener("pageshow", refreshIfStale);
    return () => {
      document.removeEventListener("visibilitychange", refreshIfStale);
      window.removeEventListener("pageshow", refreshIfStale);
    };
  }, [refreshIfStale]);

  const symbol =
    (fromSnapshot ? map?.token.symbol : undefined) ??
    (map?.token.mint === mint ? map.token.symbol : undefined) ??
    curatedByMint(mint)?.symbol ??
    (preview?.token.mint === mint ? preview.token.symbol : undefined) ??
    mint.slice(0, 4).toUpperCase();
  const requestedSymbol = curatedByMint(mint)?.symbol ?? (preview?.token.mint === mint ? preview.token.symbol : undefined) ?? mint.slice(0, 4).toUpperCase();
  const badge =
    fromSnapshot && snapshot
      ? `SAVED SNAPSHOT · ${snapshot.map.token.symbol} ${(snapshot.map.meta?.window ?? "6h").toUpperCase()} · NOT LIVE`
      : (map?.meta?.resolution.label ?? resolution?.label ?? "Resolving feed…");
  const analyst = (liveMap?.meta?.resolution.source ?? resolution?.source) === "coingecko";

  const sectionVenues = map?.venues ?? [];
  const showMap = shown === "ready" && map && !map.gated && map.meta && map.series && map.pairwise && map.events;
  const challengeSnapshot = snapshot?.challenge ? { capturedAt: snapshot.capturedAt, challenge: snapshot.challenge } : null;
  const orderedPreview = useMemo(() => preview?.pools ?? [], [preview]);

  return (
    <div className="mx-auto w-full max-w-6xl px-5 pt-8">
      <header className="grid gap-6 md:grid-cols-[1fr_auto] md:items-end">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-[0.22em] text-acid">Hasbrouck information share · Solana</p>
          <h1 className="mt-2 font-serif text-5xl leading-none sm:text-6xl">
            Pool Leader
          </h1>
          <p className="mt-3 max-w-xl text-base leading-relaxed text-muted">
            {fromSnapshot ? (
              <>
                Showing a saved <span className="text-paper">{symbol}</span> snapshot, not live. You asked for{" "}
                <span className="text-paper">{requestedSymbol}</span>, which has no live result right now, so nothing below is{" "}
                {requestedSymbol} data.
              </>
            ) : (
              <>
                Which pool discovers the price of <span className="text-paper">{symbol}</span>? A venue-by-venue map of
                who moves first, estimated from CoinGecko on-chain candles.
              </>
            )}
          </p>
        </div>
        <div className="md:text-right">
          <p
            className={`inline-block border px-2 py-1 font-mono text-[11px] tracking-[0.14em] ${
              analyst && !fromSnapshot ? "border-acid/70 text-acid" : "border-amber/70 text-amber"
            }`}
          >
            {badge}
          </p>
          <p className="mt-2 text-xs text-muted">Data by CoinGecko API</p>
        </div>
      </header>

      <div className="rule my-6" />

      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="flex flex-wrap gap-x-4 gap-y-2" role="group" aria-label="Curated Solana tokens">
          {CURATED_TOKENS.map((token) => {
            const active = token.mint === mint;
            return (
              <button
                key={token.mint}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  setLookupError(null);
                  setMint(token.mint);
                }}
                className={`font-serif text-2xl ${active ? "text-acid underline decoration-acid/70 underline-offset-8" : "text-paper/80 hover:text-paper"}`}
              >
                {token.symbol}
              </button>
            );
          })}
        </div>
        <form
          className="flex flex-col gap-2 sm:flex-row sm:items-end"
          onSubmit={(event) => {
            event.preventDefault();
            const next = query.trim();
            const curated = findCurated(next);
            if (curated && !isSolanaMint(next)) {
              setLookupError(null);
              setMint(curated.mint);
              return;
            }
            if (!isSolanaMint(next)) {
              setLookupError("Enter a curated symbol or name (PUMP, Solana, Jupiter…) or a Solana mint address (base58, 32–44 characters).");
              return;
            }
            setLookupError(null);
            setMint(next);
          }}
        >
          <label className="block">
            <span className="font-mono text-[11px] uppercase tracking-[0.16em] text-muted">Symbol, name, or mint</span>
            <input
              value={query}
              list="curated-tokens"
              onChange={(event) => setQuery(event.target.value)}
              placeholder="PUMP, Jupiter, or any Solana mint"
              spellCheck={false}
              className="mt-1 w-full min-w-[260px] border-b border-paper/30 bg-transparent py-1 font-mono text-sm outline-none placeholder:text-muted/60"
            />
          </label>
          <datalist id="curated-tokens">
            {CURATED_TOKENS.map((token) => (
              <option key={token.mint} value={token.symbol}>
                {token.name}
              </option>
            ))}
          </datalist>
          <button type="submit" className="border border-paper/20 px-3 py-2 font-mono text-[11px] uppercase tracking-[0.14em] hover:border-acid">
            Look up
          </button>
        </form>
      </div>
      {lookupError ? <p className="mt-2 text-sm text-rose">{lookupError}</p> : null}

      <div className="mt-5 flex items-center justify-between gap-4">
        <div className="flex gap-4" role="radiogroup" aria-label="Window">
          {WINDOWS.map((item) => (
            <button
              key={item}
              type="button"
              role="radio"
              aria-checked={item === windowId}
              onClick={() => setWindowId(item)}
              className={`font-mono text-xs uppercase tracking-[0.16em] ${item === windowId ? "text-acid" : "text-muted hover:text-paper"}`}
            >
              {item}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap justify-end gap-4 font-mono text-[11px] uppercase tracking-[0.16em]">
          <button
            type="button"
            className="text-muted hover:text-paper disabled:opacity-40"
            onClick={() => setAttempt((current) => current + 1)}
            disabled={phase === "loading"}
            title="Re-run the analysis. Finished analyses are reused for up to 30 seconds to protect the data quota."
          >
            Refresh
          </button>
          <button
            type="button"
            className="text-muted hover:text-paper disabled:opacity-40"
            disabled={!showMap || !map || fromSnapshot}
            onClick={() => map && download(exportFileName(map, "csv"), "text/csv", mapToCsv(map))}
          >
            CSV
          </button>
          <button
            type="button"
            className="text-muted hover:text-paper disabled:opacity-40"
            disabled={!showMap || !map || fromSnapshot}
            onClick={() => map && download(exportFileName(map, "json"), "application/json", JSON.stringify(map, null, 2))}
          >
            JSON
          </button>
          <button type="button" className="text-muted hover:text-paper disabled:opacity-40" onClick={() => setShareOpen(true)} disabled={!showMap || fromSnapshot}>
            Share
          </button>
          <Link href="/methodology" className="text-muted hover:text-paper">
            Method
          </Link>
        </div>
      </div>

      {phase === "ready" && !fromSnapshot && map?.meta?.generatedAt ? (
        <p className="mt-3 font-mono text-[11px] text-muted">
          Last analysis {formatTs(Math.floor(map.meta.generatedAt / 1000))} · {ago(now - map.meta.generatedAt)}
          {map.meta.cacheSeconds ? ` · server reuses results for ${map.meta.cacheSeconds}s` : ""}
          {now - map.meta.generatedAt > STALE_AFTER_MS ? <span className="ml-2 text-amber">Stale: press Refresh</span> : null}
        </p>
      ) : null}

      <section className="mt-8" aria-busy={phase === "loading"}>
        {phase === "loading" ? (
          <div>
            <p className="max-w-2xl text-sm leading-relaxed text-muted">
              Reading Solana pools. The public feed is paced at about one request every two and a half seconds so a
              live demo does not trip a 429. A six-pool token usually lands in under half a minute; the result is cached after that.
            </p>
            {orderedPreview.length ? (
              <ul className="mt-4 flex flex-wrap gap-2">
                {orderedPreview.map((pool) => (
                  <li key={pool.address} className="border border-paper/15 px-2 py-1 font-mono text-xs text-paper/80">
                    {pool.displayName ?? `${pool.dexLabel} · ${pool.name}`}
                  </li>
                ))}
              </ul>
            ) : null}
            <div className="mt-6 space-y-3">
              {Array.from({ length: 4 }, (_, index) => (
                <div key={index} className="loading-bar h-10 border-t border-paper/10 bg-paper/5" />
              ))}
            </div>
          </div>
        ) : null}

        {phase === "error" ? (
          <div className="border border-rose/40 bg-panel p-5">
            <p className="font-serif text-2xl">The tape did not come back.</p>
            <p className="mt-2 max-w-xl text-sm text-muted">{error}</p>
            <button
              type="button"
              className="mt-4 border border-paper/20 px-3 py-2 font-mono text-[11px] uppercase tracking-[0.14em]"
              onClick={() => setAttempt((current) => current + 1)}
            >
              Retry
            </button>
          </div>
        ) : null}

        {phase === "ready" && liveMap?.gated ? (
          <div className="border border-amber/40 bg-panel p-5">
            <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-amber">{gatedKicker(liveMap.reason)}</p>
            <p className="mt-2 max-w-2xl font-serif text-3xl leading-tight">{liveMap.message}</p>
            {liveMap.coverage ? (
              <p className="mt-3 font-mono text-xs text-muted">{formatGatedCoverage(liveMap.coverage, liveMap.reason)}. Data by CoinGecko API.</p>
            ) : null}
            {liveMap.pools.length ? (
              <ul className="mt-4 space-y-1 font-mono text-sm text-muted">
                {liveMap.pools.map((pool) => (
                  <li key={pool.address}>
                    {pool.displayName ?? `${pool.dexLabel} · ${pool.name}`}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-sm text-muted">Nothing cleared the liquidity, volume, and quote filters.</p>
            )}
          </div>
        ) : null}

        {fromSnapshot && snapshot ? (
          <div className="mt-4 border border-amber/50 bg-panel p-4">
            <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-amber">Saved demo snapshot, not live</p>
            <p className="mt-2 max-w-3xl text-sm leading-relaxed text-paper/90">
              {snapshotBannerText({
                requested: { symbol: requestedSymbol, window: windowId },
                shown: { symbol: snapshot.map.token.symbol, window: snapshot.map.meta?.window ?? "6h" },
                capturedWat: formatTsWat(Math.floor(snapshot.capturedAt / 1000)),
                capturedUtc: formatTs(Math.floor(snapshot.capturedAt / 1000)),
                age: formatAgo(now - snapshot.capturedAt),
              })}
            </p>
            <button
              type="button"
              className="mt-3 border border-paper/20 px-3 py-2 font-mono text-[11px] uppercase tracking-[0.14em] hover:border-acid"
              onClick={() => setAttempt((current) => current + 1)}
            >
              Retry live
            </button>
          </div>
        ) : null}

        {showMap && map?.meta && map.series && map.pairwise && map.events ? (
          <div className="mt-6 space-y-12">
            <Insight map={map} symbol={symbol} />

            <section id="challenge" className="scroll-mt-6">
              <SectionKicker kicker="CoinGecko Analyst" title="Resolution Challenge" aside="1s vs 15s vs 60s, same candles" />
              <ResolutionChallenge
                mint={fromSnapshot && snapshot ? snapshot.map.token.mint : mint}
                symbol={symbol}
                analyst={analyst && !fromSnapshot}
                snapshot={challengeSnapshot}
                snapshotOnly={fromSnapshot}
                windowId={windowId}
              />
            </section>

            <section>
              <SectionKicker
                kicker="Venue leader"
                title="Who has the permanent innovation"
                aside={`${map.meta.nObs.toLocaleString()} bars · VECM lag ${map.meta.lags} · ${map.meta.nPerms} orderings`}
              />
              <Scoreboard
                venues={sectionVenues}
                status={map.status ?? "contested"}
                ggReliable={map.meta.ggReliable}
                boundScale={map.meta.boundScale}
                refAddress={map.meta.refAddress}
              />
              <p className="mt-4 max-w-3xl text-sm leading-relaxed text-muted">{map.meta.caveat}</p>
              <p className="mt-2 font-mono text-xs text-muted">{formatCoverage(map.meta.coverage)}.</p>
              <p className="mt-2 font-mono text-xs text-muted">
                Mean ordering-bound width {(map.meta.boundWidth * 100).toFixed(1)} pp. Reference pool {map.meta.refAddress.slice(0, 4)}.
                Data by CoinGecko API.
              </p>
              {map.omitted?.length ? (
                <p className="mt-3 max-w-3xl text-sm leading-relaxed text-muted">
                  Listed but not in this race:{" "}
                  {dedupeLabels(map.omitted.map((pool) => pool.displayName ?? `${pool.dexLabel} · ${pool.name}`)).join("; ")}.{" "}
                  {omittedReason(map.omitted)}
                </p>
              ) : null}
            </section>

            <section>
              <SectionKicker kicker="Transparency" title="Model diagnostics" aside="Checks, variability, limits" />
              <Diagnostics map={map} />
            </section>

            <section>
              <SectionKicker kicker="Pairwise" title="Lead–lag heatmap" aside="Signed lag, score, correlation" />
              <Heatmap
                venues={sectionVenues}
                ll={map.pairwise.ll}
                lagSeconds={map.pairwise.lagSeconds}
                peakCorr={map.pairwise.peakCorr}
                weak={map.pairwise.weak}
                inverse={map.pairwise.inverse}
                pairThreshold={map.pairwise.threshold}
                range={map.meta.corrThresholdRange}
                draws={map.meta.nullDraws}
                barSeconds={map.meta.resolution.barSeconds}
              />
            </section>

            <section id="tape" className="scroll-mt-6">
              <SectionKicker kicker="Tape" title="Prices and the reference spread" aside="Amber ticks mark replay events" />
              <PriceSpread
                series={map.series}
                venues={sectionVenues}
                eventTs={map.events.map((event) => event.ts)}
                markerTs={markerTs}
              />
            </section>

            <section>
              <SectionKicker kicker="Replay" title="Who moved first" aside="Largest jumps in the window" />
              <EventReplay
                events={map.events}
                venues={sectionVenues}
                barSeconds={map.meta.resolution.barSeconds}
                onShowOnChart={(ts) => {
                  setMarkerTs(ts);
                  document.getElementById("tape")?.scrollIntoView({ behavior: "smooth", block: "start" });
                }}
              />
            </section>

          </div>
        ) : null}
      </section>

      {showMap && map && map.share && !fromSnapshot ? (
        <ShareModal
          open={shareOpen}
          onClose={() => setShareOpen(false)}
          mint={mint}
          windowId={windowId}
          symbol={symbol}
          share={map.share}
          status={map.status}
        />
      ) : null}
    </div>
  );
}

function gatedKicker(reason: MapResponse["reason"]): string {
  if (reason === "inactive") return "Too little overlapping activity";
  if (reason === "short_sample") return "Sample is too short";
  if (reason === "unstable") return "Shares were not stable";
  if (reason === "unidentified") return "Not enough evidence to name a leader";
  return "Needs two liquid pools";
}

function omittedReason(omitted: NonNullable<MapResponse["omitted"]>): string {
  const reasons = new Set(omitted.map((pool) => pool.reason));
  if (reasons.size === 1 && reasons.has("sparse_activity")) {
    return "They traded on too few bars in this window, so a lead-lag estimate would be mostly forward-filled prices.";
  }
  if (reasons.size === 1 && reasons.has("no_candles")) {
    return "The feed returned no usable candles for them in this window.";
  }
  if (reasons.size === 1 && reasons.has("missing_open")) {
    return "Their first overlapping bar was empty, so the panel could not open a clean series.";
  }
  return "They had no usable open, too little traded volume, or no candles in this window.";
}

function SectionKicker({ kicker, title, aside }: { kicker: string; title: string; aside: string }) {
  return (
    <div className="mb-4 flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-acid">{kicker}</p>
        <h2 className="font-serif text-3xl">{title}</h2>
      </div>
      <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-muted">{aside}</p>
    </div>
  );
}
