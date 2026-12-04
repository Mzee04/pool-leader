"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { formatLag, formatTs } from "@/lib/format";
import { crossingStep, stepAt, venueStateAt } from "@/lib/replay";
import { VENUE_COLORS } from "@/lib/tokens";
import type { MoveEvent, VenueResult } from "@/lib/types";

const STEP_MS = 650;

function stateLabel(state: ReturnType<typeof venueStateAt>, lag: number | null | undefined): string {
  if (state === "crossed") return lag === null || lag === undefined ? "moved" : lag === 0 ? "moved first" : `moved ${formatLag(lag)}`;
  if (state === "no_trade") return "zero-volume bars only";
  if (state === "missing_data") return "no data records";
  if (state === "below_threshold") return "traded, below threshold";
  return "waiting";
}

export function EventReplay({
  events,
  venues,
  barSeconds,
  onShowOnChart,
}: {
  events: MoveEvent[];
  venues: VenueResult[];
  barSeconds: number;
  onShowOnChart?: (ts: number) => void;
}) {
  const [selected, setSelected] = useState(0);
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(false);
  const stepRef = useRef(0);
  stepRef.current = step;
  const event = events[selected];
  const path = event?.path;
  const lastStep = Math.max(0, (path?.[0]?.length ?? 1) - 1);

  const crossings = useMemo(
    () =>
      event && path && event.thresholdBps !== undefined && event.direction !== undefined
        ? path.map((row) => crossingStep(row, event.thresholdBps!, event.direction!))
        : [],
    [event, path],
  );

  useEffect(() => {
    setStep(path ? lastStep : 0);
    setPlaying(false);
  }, [selected, path, lastStep]);

  // Each play run is timed from its own start, so every step is shown for exactly STEP_MS.
  const run = useRef<{ startedAt: number; base: number } | null>(null);
  useEffect(() => {
    if (!playing) {
      run.current = null;
      return;
    }
    run.current = { startedAt: performance.now(), base: stepRef.current };
    const timer = setInterval(() => {
      const started = run.current;
      if (!started) return;
      const next = stepAt(started.base, performance.now() - started.startedAt, STEP_MS, lastStep);
      setStep((current) => (current === next ? current : next));
      if (next >= lastStep) setPlaying(false);
    }, 50);
    return () => clearInterval(timer);
  }, [playing, lastStep]);

  if (!events.length || !event) {
    return <p className="text-sm text-muted">No distinct jumps in this window.</p>;
  }

  const animated = Boolean(path && event.windowTs && event.thresholdBps !== undefined);
  const extent = Math.max(1, ...(path ?? []).flat().map((value) => Math.abs(value)));

  return (
    <div className="grid gap-6 lg:grid-cols-[260px_1fr]">
      <ol className="divide-y divide-paper/10 border-y border-paper/10" aria-label="Largest jumps in the window">
        {events.map((item, index) => {
          const positive = item.returnBps >= 0;
          const active = index === selected;
          return (
            <li key={`${item.ts}-${item.leaderIndex}`}>
              <button
                type="button"
                aria-pressed={active}
                onClick={() => setSelected(index)}
                className={`w-full px-2 py-3 text-left ${active ? "bg-panel" : "hover:bg-panel/50"}`}
              >
                <span className="block font-mono text-xs text-muted">{formatTs(item.ts)}</span>
                <span className={`font-mono text-base ${positive ? "text-sea" : "text-rose"}`}>
                  {positive ? "+" : "−"}
                  {Math.abs(item.returnBps).toFixed(1)} bp
                </span>
                <span className="ml-2 font-serif text-sm text-paper/80">
                  {item.simultaneous ? "simultaneous" : `${venues[item.leaderIndex]?.shortLabel ?? "A pool"} first`}
                </span>
              </button>
            </li>
          );
        })}
      </ol>

      <div>
        {event.simultaneous ? (
          <p className="font-serif text-2xl">
            Simultaneous: order unresolved at this resolution
            <span className="mt-1 block font-mono text-xs text-muted">
              {(event.leaderIndexes ?? []).map((index) => venues[index]?.shortLabel ?? "A pool").join(" · ")} cleared the threshold
              inside the same {barSeconds}s candle
            </span>
          </p>
        ) : (
          <p className="font-serif text-2xl">{venues[event.leaderIndex]?.shortLabel ?? "A pool"} repriced first</p>
        )}

        {animated ? (
          <>
            <div className="mt-4 flex flex-wrap items-center gap-2 font-mono text-[11px] uppercase tracking-[0.14em]">
              <button
                type="button"
                className="border border-paper/20 px-3 py-1.5 hover:border-acid"
                onClick={() => {
                  if (step >= lastStep) setStep(0);
                  setPlaying((current) => !current);
                }}
              >
                {playing ? "Pause" : "Play"}
              </button>
              <button
                type="button"
                className="border border-paper/20 px-3 py-1.5 hover:border-acid"
                onClick={() => {
                  setStep(0);
                  stepRef.current = 0;
                  // Already playing: restart the clock from the first step; otherwise start a run.
                  if (run.current) run.current = { startedAt: performance.now(), base: 0 };
                  else setPlaying(true);
                }}
              >
                Replay
              </button>
              {onShowOnChart ? (
                <button
                  type="button"
                  className="border border-paper/20 px-3 py-1.5 hover:border-acid"
                  onClick={() => onShowOnChart(event.ts)}
                >
                  Show on chart
                </button>
              ) : null}
              <label className="ml-auto flex items-center gap-2 text-muted">
                <span className="sr-only">Replay step</span>
                <input
                  type="range"
                  min={0}
                  max={lastStep}
                  value={step}
                  onChange={(change) => {
                    setPlaying(false);
                    setStep(Number(change.target.value));
                  }}
                  className="w-32 accent-[#d6ff4a]"
                />
                <span className="normal-case tracking-normal">{formatTs(event.windowTs?.[step] ?? event.ts)}</span>
              </label>
            </div>

            <ul className="mt-4 space-y-3" aria-live="polite">
              {venues.map((venue, index) => {
                const row = path?.[index] ?? [];
                const value = row[step] ?? 0;
                const crossing = crossings[index] ?? null;
                const state = venueStateAt(step, crossing, event.states?.[index], lastStep);
                const lag = event.lagSeconds[index];
                const color = VENUE_COLORS[index % VENUE_COLORS.length];
                const width = Math.min(50, (Math.abs(value) / extent) * 50);
                return (
                  <li key={venue.address} className="grid grid-cols-[8.5rem_1fr_9.5rem] items-center gap-3">
                    <span className="truncate font-mono text-xs" style={{ color }}>
                      {venue.shortLabel}
                    </span>
                    <div className="relative h-5 bg-paper/5" aria-hidden>
                      <span className="absolute left-1/2 top-0 h-full w-px bg-paper/25" />
                      <span
                        className="absolute top-1 h-3 transition-all duration-300"
                        style={{
                          background: state === "crossed" ? color : "rgba(231,225,209,0.35)",
                          width: `${width}%`,
                          left: value >= 0 ? "50%" : `${50 - width}%`,
                        }}
                      />
                      {Array.from({ length: lastStep + 1 }, (_, tick) => (
                        <span
                          key={tick}
                          className={`absolute bottom-0 h-1 w-px ${tick === crossing ? "bg-acid" : "bg-paper/20"}`}
                          style={{ left: `${(tick / Math.max(1, lastStep)) * 100}%` }}
                        />
                      ))}
                    </div>
                    <span
                      className={`font-mono text-[11px] ${
                        state === "crossed" ? "text-acid" : state === "waiting" ? "text-muted" : "text-muted/80"
                      }`}
                    >
                      {value >= 0 ? "+" : "−"}
                      {Math.abs(value).toFixed(1)} bp · {stateLabel(state, lag)}
                    </span>
                  </li>
                );
              })}
            </ul>
            <p className="mt-4 max-w-3xl text-xs leading-relaxed text-muted">
              Detection rule: the largest single-bar move ({Math.abs(event.returnBps).toFixed(1)} bp) sets the event. A pool
              &ldquo;moved&rdquo; on the first bar within ±{Math.round(lastStep / 2)} bars whose own same-direction return reached{" "}
              {event.thresholdBps?.toFixed(1)} bp (40% of the trigger). Bars are {barSeconds}s candles, so pools that clear it in
              the same bar are simultaneous. &ldquo;Traded, below threshold&rdquo; printed trades but never moved that far;
              &ldquo;zero-volume bars only&rdquo; has candle records that all report zero volume (confirmed idle);
              &ldquo;no data records&rdquo; has no traded bar and at least one bar the source did not return, so no-trade is not confirmed. Either way the price was carried forward. Candle-based timing, not
              transaction-level proof of causation.
            </p>
          </>
        ) : (
          <ul className="mt-2 flex flex-wrap gap-2">
            {venues.map((venue, index) => {
              const lag = event.lagSeconds[index];
              const missing = lag === null || lag === undefined;
              return (
                <li key={venue.address} className="border border-paper/15 px-2 py-1 font-mono text-[11px] text-muted">
                  {venue.shortLabel} {missing ? "did not cross threshold" : formatLag(lag)}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
