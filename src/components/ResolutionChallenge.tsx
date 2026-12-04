"use client";

import { useState } from "react";

import { formatShare, formatTs } from "@/lib/format";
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
    ? ` Rank changes: ${result.comparison.rankChanges.map((item) => `${item.shortLabel} ${item.coarse}→${item.fine}`).join(", ")}.`
    : "";
  return `${direction}${leader}${ranks}`;
}

export function ResolutionChallenge({ mint, symbol, analyst }: { mint: string; symbol: string; analyst: boolean }) {
  const [state, setState] = useState<{ phase: "idle" | "loading" | "done" | "error"; result?: ChallengeResponse; error?: string; mint?: string }>({
    phase: "idle",
  });
  const current = state.mint === mint ? state : { phase: "idle" as const };

  const run = async () => {
    setState({ phase: "loading", mint });
    try {
      const response = await fetch(`/api/challenge?token=${mint}`);
      const body = (await response.json()) as ChallengeResponse & { error?: string };
      if (!response.ok) throw new Error(body.error || "The challenge did not come back.");
      setState({ phase: "done", result: body, mint });
    } catch (reason) {
      setState({ phase: "error", error: reason instanceof Error ? reason.message : "The challenge did not come back.", mint });
    }
  };

  const result = current.phase === "done" ? current.result : undefined;

  return (
    <div>
      <p className="max-w-3xl text-sm leading-relaxed text-muted">
        Same token, same pools, same hour, same underlying CoinGecko 1-second candles. The candles are re-bucketed into
        15-second and 60-second bars and the model is re-fitted at each size, so the only thing that changes is the
        sampling resolution. Whatever the data says is shown, including when finer bars do not help.
      </p>
      {current.phase === "idle" || current.phase === "error" ? (
        <div className="mt-4">
          <button
            type="button"
            disabled={!analyst}
            onClick={run}
            className="bg-acid px-4 py-2 font-mono text-xs uppercase tracking-[0.14em] text-ink disabled:cursor-not-allowed disabled:bg-paper/20 disabled:text-muted"
          >
            Run the challenge for {symbol} (last hour)
          </button>
          <p className="mt-2 font-mono text-[11px] text-muted">
            {analyst
              ? "Reads about four Analyst pages per pool. Results are cached for ten minutes."
              : "Needs the CoinGecko Analyst feed for 1-second candles, which is not active right now."}
          </p>
          {current.phase === "error" ? <p className="mt-2 text-sm text-rose">{current.error}</p> : null}
        </div>
      ) : null}
      {current.phase === "loading" ? (
        <div className="mt-4 space-y-3" aria-busy>
          <p className="text-sm text-muted">Reading an hour of 1-second candles for every pool and fitting three models…</p>
          <div className="grid gap-3 md:grid-cols-3">
            {[0, 1, 2].map((index) => (
              <div key={index} className="loading-bar h-48 border border-paper/10 bg-paper/5" />
            ))}
          </div>
        </div>
      ) : null}
      {result && !result.available ? <p className="mt-4 border border-amber/40 bg-panel p-4 text-sm text-amber">{result.message}</p> : null}
      {result && result.available ? (
        <div className="mt-5">
          <p className="max-w-3xl font-serif text-2xl leading-snug">{verdict(result)}</p>
          <div className="mt-4 grid gap-3 md:grid-cols-3">
            {result.levels.map((level, index) => (
              <LevelColumn key={level.barSeconds} level={level} highlight={index === 0} />
            ))}
          </div>
          <p className="mt-3 font-mono text-[11px] text-muted">
            {formatTs(result.startTs)} → {formatTs(result.endTs)} · pools: {result.pools.map((pool) => pool.shortLabel).join(", ")}
            {result.omitted.length
              ? ` · left out (traded on under half of the 1-second bars): ${result.omitted.map((pool) => pool.name).join("; ")}`
              : ""}{" "}
            · run {formatTs(Math.floor(result.generatedAt / 1000))} · Data by CoinGecko API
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
