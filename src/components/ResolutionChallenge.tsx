"use client";

import { useEffect, useState } from "react";

import { isCurrentSchema, SCHEMA_VERSION } from "@/lib/schema";
import { challengeWindowNote, dedupeLabels, formatAgo, formatShare, formatTs, formatTsWat } from "@/lib/format";
import type { ChallengeLevel, ChallengeResponse } from "@/lib/challenge-types";

function LevelColumn({ level, highlight }: { level: ChallengeLevel; highlight: boolean }) {
  return (
    <div className={`border p-4 ${highlight ? "border-acid/50" : "border-paper/10"} bg-panel/60`}>
      <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-muted">{level.barSeconds === 1 ? "High resolution" : level.barSeconds >= 60 ? "Standard" : "Intermediate"}</p>
      <p className="mt-1 font-serif text-3xl">{level.label} bars</p>
      <p className="mt-1 font-mono text-[11px] text-muted">
        {level.nObs.toLocaleString("en-US")} bars{level.ok ? ` · VECM lag ${level.lags} · ${level.nPerms} orderings` : ""}
      </p>
      {level.ok && level.venues ? (
        <>
          <p className="mt-3 font-mono text-[11px] uppercase tracking-[0.16em] text-muted">Mean bound width</p>
          <p className={`font-serif text-4xl ${highlight ? "text-acid" : "text-paper"}`}>{((level.boundWidth ?? 0) * 100).toFixed(1)} pp</p>
          <p className={`mt-1 font-mono text-[11px] ${level.status === "leader" ? "text-acid" : "text-amber"}`}>
            {level.status === "leader" ? "Leader: bounds clear the field" : "Contested: bounds overlap"}
          </p>
          <ul className="mt-3 space-y-1.5 font-mono text-xs">
            {level.venues
              .slice()
              .sort((a, b) => a.rank - b.rank)
              .map((venue) => (
                <li key={venue.address} className="flex justify-between gap-3">
                  <span className="text-paper">
                    {String(venue.rank).padStart(2, "0")} {venue.shortLabel}
                  </span>
                  <span className="text-muted">
                    <span className="text-acid">{formatShare(venue.isMid)}</span> [{formatShare(venue.isLo)}–{formatShare(venue.isHi)}]
                  </span>
                </li>
              ))}
          </ul>
        </>
      ) : (
        <p className="mt-3 text-sm text-amber">{level.reason ?? "No shares at this resolution."}</p>
      )}
    </div>
  );
}

function verdict(result: Extract<ChallengeResponse, { available: true }>): string {
  const fine = result.levels[0];
  const coarse = result.levels[result.levels.length - 1];
  const delta = result.comparison.boundWidthChangePp;
  if (!fine || !coarse) return "";
  if (!fine.ok && !coarse.ok) return "Neither resolution produced identified shares in this hour, so there is nothing to compare.";
  if (!coarse.ok) return `At ${coarse.label} the model could not name shares (${coarse.reason}) while ${fine.label} bars could. That gap is itself the resolution effect in this hour.`;
  if (!fine.ok) return `At ${fine.label} the model could not name shares (${fine.reason}), while ${coarse.label} bars could. In this hour the finer data did not help.`;
  if (delta === null) return "";
  const direction =
    Math.abs(delta) < 0.5
      ? `Mean ordering-bound width barely changed (${delta >= 0 ? "" : "−"}${Math.abs(delta).toFixed(1)} pp).`
      : delta > 0
        ? `1-second bars narrowed the mean ordering-bound width by ${delta.toFixed(1)} pp versus ${coarse.label} bars.`
        : `1-second bars widened the mean ordering-bound width by ${Math.abs(delta).toFixed(1)} pp versus ${coarse.label} bars.`;
  const leader = result.comparison.leaderChanged
    ? " The #1 pool changes between resolutions."
    : " The #1 pool is the same at both resolutions.";
  const ranks = result.comparison.rankChanges.length
    ? ` Rank at 1m → 1s: ${result.comparison.rankChanges.map((item) => `${item.shortLabel} ${item.coarse}→${item.fine}`).join(", ")}.`
    : "";
  return `${direction}${leader}${ranks}`;
}

type Available = Extract<ChallengeResponse, { available: true }>;
type Saved = { capturedAt: number; challenge: Available };
type Phase = "idle" | "loading" | "done" | "error";

/** Data window, how old its end is, and when the run was computed. Age ticks while the page is open. */
function Freshness({ result, now, saved }: { result: Available; now: number; saved?: number }) {
  const dataAge = now - result.endTs * 1000;
  return (
    <p className="mt-3 font-mono text-[11px] text-muted">
      Data window {formatTs(result.startTs)} → {formatTs(result.endTs)} · ends {formatAgo(dataAge)}
      {saved === undefined ? ` · computed ${formatAgo(now - result.generatedAt)}` : ` · snapshot captured ${formatTs(Math.floor(saved / 1000))}`}
      {saved === undefined && dataAge > 90 * 60_000 ? <span className="ml-2 text-amber">Older than 90 minutes: rerun for the latest hour</span> : null}
    </p>
  );
}

export function ResolutionChallenge({
  mint,
  symbol,
  analyst,
  snapshot,
  snapshotOnly = false,
  windowId = "1h",
}: {
  /** The page's selected window; the challenge ignores it and says so. */
  windowId?: string;
  mint: string;
  symbol: string;
  analyst: boolean;
  /** A saved real run, shown (labelled) when the live run is unavailable. */
  snapshot?: Saved | null;
  /** Show only the saved run: the page itself is showing the demo snapshot. */
  snapshotOnly?: boolean;
}) {
  const [state, setState] = useState<{ phase: Phase; result?: ChallengeResponse; error?: string; mint?: string }>({ phase: "idle" });
  const [now, setNow] = useState(() => Date.now());
  const [useSaved, setUseSaved] = useState(false);
  const current = state.mint === mint ? state : { phase: "idle" as Phase };

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => setUseSaved(false), [mint]);

  const run = async (fresh: boolean) => {
    setUseSaved(false);
    setState((previous) => ({ phase: "loading", mint, result: previous.mint === mint ? previous.result : undefined }));
    try {
      const fetchOnce = async (bust: boolean) => {
        const response = await fetch(`/api/challenge?token=${mint}&v=${SCHEMA_VERSION}${bust ? `&fresh=1&r=${Date.now()}` : ""}`, {
          cache: bust ? "no-store" : "default",
        });
        const parsed = (await response.json()) as ChallengeResponse & { error?: string };
        if (!response.ok) throw new Error(parsed.error || "The challenge did not come back.");
        return parsed;
      };
      let body = await fetchOnce(fresh);
      // A result from an older schema (for example an old bound scale) is never shown: refetch once past every cache.
      if (body.available && !isCurrentSchema(body)) body = await fetchOnce(true);
      if (body.available && !isCurrentSchema(body)) throw new Error("The server sent an out-of-date challenge. Reload the page.");
      setNow(Date.now());
      setState({ phase: "done", result: body, mint });
    } catch (reason) {
      setState((previous) => ({
        phase: "error",
        error: reason instanceof Error ? reason.message : "The challenge did not come back.",
        mint,
        result: previous.mint === mint ? previous.result : undefined,
      }));
    }
  };

  const live = current.phase === "done" ? current.result : undefined;
  const liveOk = live && live.available ? live : undefined;
  const failure = current.phase === "error" ? current.error : live && !live.available ? live.message : undefined;
  const showSaved = Boolean(snapshot) && (snapshotOnly || useSaved || (Boolean(failure) && !liveOk && current.phase !== "loading"));
  const result: Available | undefined = showSaved ? snapshot?.challenge : liveOk;
  const busy = current.phase === "loading";

  return (
    <div>
      <p className="max-w-3xl text-sm leading-relaxed text-muted">
        Same token, same pools, same hour, same underlying CoinGecko 1-second candles. The candles are re-bucketed into
        15-second and 60-second bars and the model is re-fitted at each size, so the only thing that changes is the
        sampling resolution. Whatever the data says is shown, including when finer bars do not help.
      </p>
      {showSaved && snapshot ? (
        <p className="mt-4 border border-amber/40 bg-panel p-3 text-sm text-amber">
          Saved demo run, not live: {snapshot.challenge.token.symbol} over {formatTs(snapshot.challenge.startTs)} → {formatTs(snapshot.challenge.endTs)}, captured{" "}
          {formatTsWat(Math.floor(snapshot.capturedAt / 1000))} ({formatTs(Math.floor(snapshot.capturedAt / 1000))}, {formatAgo(now - snapshot.capturedAt)}).
        </p>
      ) : null}
      {!snapshotOnly ? (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={!analyst || busy}
            onClick={() => void run(Boolean(liveOk) || current.phase === "error")}
            className="bg-acid px-4 py-2 font-mono text-xs uppercase tracking-[0.14em] text-ink disabled:cursor-not-allowed disabled:bg-paper/20 disabled:text-muted"
          >
            {busy ? "Running…" : liveOk ? `Rerun for the latest hour` : current.phase === "error" ? "Retry the challenge" : `Run the challenge for ${symbol} (last hour)`}
          </button>
          {snapshot && !showSaved ? (
            <button
              type="button"
              onClick={() => setUseSaved(true)}
              className="border border-paper/20 px-3 py-2 font-mono text-[11px] uppercase tracking-[0.14em] text-muted hover:border-acid hover:text-paper"
            >
              Show saved demo run
            </button>
          ) : null}
          {showSaved ? (
            <button
              type="button"
              disabled={!analyst || busy}
              onClick={() => void run(false)}
              className="border border-paper/20 px-3 py-2 font-mono text-[11px] uppercase tracking-[0.14em] text-muted hover:border-acid hover:text-paper disabled:opacity-40"
            >
              Run live instead
            </button>
          ) : null}
        </div>
      ) : null}
      {!snapshotOnly && challengeWindowNote(windowId) ? (
        <p className="mt-2 font-mono text-[11px] text-amber" data-testid="challenge-window-note">
          {challengeWindowNote(windowId)}
        </p>
      ) : null}
      {!snapshotOnly ? (
        <p className="mt-2 font-mono text-[11px] text-muted">
          {analyst
            ? "Reads about four Analyst pages per pool. Results are cached for ten minutes; a rerun refetches the latest hour unless one finished in the last minute."
            : "Needs the CoinGecko Analyst feed for 1-second candles, which is not active right now."}
        </p>
      ) : null}
      {failure ? (
        <p className="mt-3 border border-rose/40 bg-panel p-3 text-sm text-rose">
          {failure}
          {snapshot ? " Showing the saved real run below instead." : ""}
        </p>
      ) : null}
      {busy ? (
        <div className="mt-4 space-y-3" aria-busy>
          <p className="text-sm text-muted">Reading an hour of 1-second candles for every pool and fitting three models…</p>
          <div className="grid gap-3 md:grid-cols-3">
            {[0, 1, 2].map((index) => (
              <div key={index} className="loading-bar h-48 border border-paper/10 bg-paper/5" />
            ))}
          </div>
        </div>
      ) : null}
      {result && !busy ? (
        <div className="mt-5">
          <p className="max-w-3xl font-serif text-2xl leading-snug">{verdict(result)}</p>
          <div className="mt-4 grid gap-3 md:grid-cols-3">
            {result.levels.map((level, index) => (
              <LevelColumn key={level.barSeconds} level={level} highlight={index === 0} />
            ))}
          </div>
          <Freshness result={result} now={now} saved={showSaved ? snapshot?.capturedAt : undefined} />
          <p className="mt-1 font-mono text-[11px] text-muted">
            Pools: {result.pools.map((pool) => pool.shortLabel).join(", ")}
            {result.omitted.length
              ? ` · left out (traded on under half of the 1-second bars): ${dedupeLabels(result.omitted.map((pool) => pool.name)).join("; ")}`
              : ""}{" "}
            · Data by CoinGecko API
          </p>
          <p className="mt-2 max-w-3xl text-xs text-muted">
            Narrower bounds mean the ranking depends less on the arbitrary Cholesky ordering. They are not confidence
            intervals, and one hour is a single sample: rerun later and the result can differ.
          </p>
        </div>
      ) : null}
    </div>
  );
}
