"use client";

import { useState, type PointerEvent } from "react";

import { formatTs } from "@/lib/format";
import { VENUE_COLORS } from "@/lib/tokens";
import type { MapSeries, VenueResult } from "@/lib/types";

const WIDTH = 760;
const HEIGHT = 188;
const PAD = { l: 48, r: 16, t: 16, b: 22 };

function scale(values: number[], index: number, min: number, max: number, count: number): [number, number] {
  const innerW = WIDTH - PAD.l - PAD.r;
  const innerH = HEIGHT - PAD.t - PAD.b;
  const x = PAD.l + (count <= 1 ? 0 : index / (count - 1)) * innerW;
  const span = max - min || 1;
  const y = PAD.t + (1 - (values[index]! - min) / span) * innerH;
  return [x, y];
}

function linePath(values: number[], min: number, max: number): string {
  return values
    .map((_, index) => {
      const [x, y] = scale(values, index, min, max, values.length);
      return `${index === 0 ? "M" : "L"}${x.toFixed(2)},${y.toFixed(2)}`;
    })
    .join(" ");
}

function extent(rows: number[][]): [number, number] {
  let min = Infinity;
  let max = -Infinity;
  for (const row of rows) {
    for (const value of row) {
      if (value < min) min = value;
      if (value > max) max = value;
    }
  }
  if (!Number.isFinite(min) || min === max) return [min - 1, max + 1];
  const pad = (max - min) * 0.08;
  return [min - pad, max + pad];
}

/** Index of the display point closest to `ts`, or null when outside the series. */
export function nearestIndex(ts: number[], target: number): number | null {
  if (!ts.length || !Number.isFinite(target)) return null;
  let best = 0;
  for (let i = 1; i < ts.length; i++) {
    if (Math.abs(ts[i]! - target) < Math.abs(ts[best]! - target)) best = i;
  }
  return best;
}

export function PriceSpread({
  series,
  venues,
  eventTs = [],
  markerTs = null,
}: {
  series: MapSeries;
  venues: VenueResult[];
  eventTs?: number[];
  markerTs?: number | null;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const count = series.ts.length;
  const xOf = (index: number) => PAD.l + (count <= 1 ? 0 : index / (count - 1)) * (WIDTH - PAD.l - PAD.r);
  const eventXs = eventTs.flatMap((ts) => {
    const index = nearestIndex(series.ts, ts);
    return index === null ? [] : [xOf(index)];
  });
  const markerIndex = markerTs === null ? null : nearestIndex(series.ts, markerTs);
  const markerX = markerIndex === null ? null : xOf(markerIndex);
  const rebased = series.prices.map((row) => {
    const base = row[0] || 1;
    return row.map((value) => (value / base - 1) * 100);
  });
  const [priceMin, priceMax] = extent(rebased);
  const spreadRows = series.spreadsBps.slice(1);
  const spreadAbs = Math.max(1, ...spreadRows.flat().map((value) => Math.abs(value)));
  const spreadMin = -spreadAbs * 1.08;
  const spreadMax = spreadAbs * 1.08;

  const hoverAt = (event: PointerEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / rect.width) * WIDTH;
    const inner = WIDTH - PAD.l - PAD.r;
    const ratio = (x - PAD.l) / inner;
    const index = Math.round(ratio * Math.max(0, count - 1));
    setHover(Math.max(0, Math.min(count - 1, index)));
  };

  const hoverX = hover === null ? null : scale(rebased[0] ?? [0], hover, priceMin, priceMax, count)[0];

  return (
    <div>
      <div className="mb-3 flex flex-wrap gap-x-4 gap-y-1">
        {venues.map((venue, index) => (
          <span key={venue.address} className="inline-flex items-center gap-2 font-mono text-xs text-muted">
            <span className="inline-block h-2 w-2" style={{ background: VENUE_COLORS[index % VENUE_COLORS.length] }} />
            {venue.shortLabel}
          </span>
        ))}
      </div>
      {hover !== null ? (
        <p className="mb-2 font-mono text-xs text-paper">
          {formatTs(series.ts[hover] ?? 0)}
          {venues.map((venue, index) => (
            <span key={venue.address}>
              {" "}
              · <span style={{ color: VENUE_COLORS[index % VENUE_COLORS.length] }}>{venue.shortLabel}</span>{" "}
              {formatPx(series.prices[index]?.[hover])}
            </span>
          ))}
        </p>
      ) : (
        <p className="mb-2 text-sm text-muted">Move across either panel. The crosshair and prices stay in sync.</p>
      )}
      <ChartFrame
        label="Rebased price, percent from the first print in the window"
        values={rebased}
        min={priceMin}
        max={priceMax}
        unit="%"
        hover={hover}
        hoverX={hoverX}
        onMove={hoverAt}
        onLeave={() => setHover(null)}
        eventXs={eventXs}
        markerX={markerX}
        formatTick={(value) => `${value.toFixed(2)}%`}
      />
      <ChartFrame
        label="Spread versus the reference pool, basis points"
        values={series.spreadsBps}
        min={spreadMin}
        max={spreadMax}
        unit="bp"
        hover={hover}
        hoverX={hoverX}
        onMove={hoverAt}
        onLeave={() => setHover(null)}
        eventXs={eventXs}
        markerX={markerX}
        formatTick={(value) => value.toFixed(1)}
        zero
      />
      {hover !== null ? (
        <p className="mt-2 font-mono text-xs text-muted">
          Spread vs reference:{" "}
          {venues
            .map((venue, index) => `${venue.shortLabel} ${series.spreadsBps[index]?.[hover]?.toFixed(1) ?? "—"} bp`)
            .join(" · ")}
        </p>
      ) : null}
    </div>
  );
}

function formatPx(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) return "—";
  if (value >= 100) return `$${value.toFixed(2)}`;
  if (value >= 1) return `$${value.toFixed(3)}`;
  return `$${value.toPrecision(3)}`;
}

function ChartFrame({
  label,
  values,
  min,
  max,
  unit,
  hover,
  hoverX,
  onMove,
  onLeave,
  formatTick,
  zero = false,
  eventXs = [],
  markerX = null,
}: {
  label: string;
  values: number[][];
  min: number;
  max: number;
  unit: string;
  hover: number | null;
  hoverX: number | null;
  onMove: (event: PointerEvent<SVGSVGElement>) => void;
  onLeave: () => void;
  formatTick: (value: number) => string;
  zero?: boolean;
  eventXs?: number[];
  markerX?: number | null;
}) {
  const count = values[0]?.length ?? 0;
  const zeroY = zero ? scale([0], 0, min, max, 1)[1] : null;
  return (
    <figure className="mt-4">
      <figcaption className="mb-1 font-mono text-[11px] uppercase tracking-[0.16em] text-muted">{label}</figcaption>
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        className="h-auto w-full"
        role="img"
        aria-label={label}
        onPointerDown={onMove}
        onPointerMove={onMove}
        onPointerLeave={onLeave}
        onPointerCancel={onLeave}
      >
        <rect x="0" y="0" width={WIDTH} height={HEIGHT} fill="#1c1e17" />
        {zeroY !== null ? (
          <line x1={PAD.l} x2={WIDTH - PAD.r} y1={zeroY} y2={zeroY} stroke="rgba(231,225,209,0.25)" strokeDasharray="3 4" />
        ) : null}
        <text x="8" y={PAD.t + 8} fill="#a39e90" fontSize="11" fontFamily="ui-monospace, monospace">
          {formatTick(max)}
        </text>
        <text x="8" y={HEIGHT - PAD.b} fill="#a39e90" fontSize="11" fontFamily="ui-monospace, monospace">
          {formatTick(min)}
        </text>
        {values.map((row, index) => (
          <path
            key={index}
            d={linePath(row, min, max)}
            fill="none"
            stroke={VENUE_COLORS[index % VENUE_COLORS.length]}
            strokeWidth={index === 0 ? 1.8 : 1.3}
            vectorEffect="non-scaling-stroke"
          />
        ))}
        {eventXs.map((x, index) => (
          <line key={index} x1={x} x2={x} y1={HEIGHT - PAD.b} y2={HEIGHT - PAD.b + 6} stroke="#e2a35a" strokeWidth="1.5" />
        ))}
        {markerX !== null ? (
          <line x1={markerX} x2={markerX} y1={PAD.t} y2={HEIGHT - PAD.b} stroke="#d6ff4a" strokeDasharray="4 3" strokeWidth="1.2" />
        ) : null}
        {hoverX !== null && hover !== null && count > 0 ? (
          <line x1={hoverX} x2={hoverX} y1={PAD.t} y2={HEIGHT - PAD.b} stroke="rgba(231,225,209,0.55)" />
        ) : null}
      </svg>
      <p className="sr-only">{unit}</p>
    </figure>
  );
}
