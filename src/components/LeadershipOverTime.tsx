import { blockLabels, leadershipSummary, shortBlockLabels } from "@/lib/diagnostics";
import { formatShare, formatTs } from "@/lib/format";
import { VENUE_COLORS } from "@/lib/tokens";
import type { SubsampleStability, VenueResult } from "@/lib/types";

const W = 420;
const H = 170;
const PAD = { l: 38, r: 18, t: 12, b: 26 };

/** Information-share midpoints in each sub-window. Descriptive variability, not confidence intervals. */
export function LeadershipOverTime({ stability, venues }: { stability: SubsampleStability; venues: VenueResult[] }) {
  if (!stability.spread || stability.identified < 2) return null;
  const blocks = stability.blocks;
  const seconds = stability.spans?.[0] ? stability.spans[0].end - stability.spans[0].start : 0;
  const labels = seconds > 0 ? blockLabels(blocks, seconds) : Array.from({ length: blocks }, (_, b) => `Window ${b + 1}`);
  const short = seconds > 0 ? shortBlockLabels(blocks, seconds) : labels;
  const positions = stability.blockIndexes ?? stability.leaders.map((_, index) => index);
  const max = Math.max(0.1, ...stability.mids.flat());
  const top = Math.ceil(max * 10) / 10;
  const x = (block: number) => PAD.l + (blocks <= 1 ? 0 : block / (blocks - 1)) * (W - PAD.l - PAD.r);
  const y = (value: number) => PAD.t + (1 - value / top) * (H - PAD.t - PAD.b);
  const summary = leadershipSummary(stability, venues.map((venue) => venue.shortLabel));

  return (
    <figure>
      <figcaption className="font-mono text-[11px] uppercase tracking-[0.16em] text-muted">Leadership over time</figcaption>
      {summary ? <p className="mt-1 text-sm text-paper/85">{summary}</p> : null}
      <svg viewBox={`0 0 ${W} ${H}`} className="mt-2 h-auto w-full overflow-visible" role="img" aria-label={`Information-share midpoint by sub-window. ${summary ?? ""}`}>
        <rect x="0" y="0" width={W} height={H} fill="#1c1e17" />
        {[0, top / 2, top].map((tick) => (
          <g key={tick}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(tick)} y2={y(tick)} stroke="rgba(231,225,209,0.12)" />
            <text x="4" y={y(tick) + 4} fill="#a39e90" fontSize="10" fontFamily="ui-monospace, monospace">
              {Math.round(tick * 100)}%
            </text>
          </g>
        ))}
        {labels.map((label, block) => {
          const anchor = block === blocks - 1 && blocks > 1 ? "end" : block === 0 ? "start" : "middle";
          const common = { x: x(block), y: H - 8, textAnchor: anchor as "start" | "middle" | "end", fill: "#a39e90", fontSize: 10, fontFamily: "ui-monospace, monospace" };
          return (
            <g key={label}>
              {/* Compact ticks under 640px so the last label can never be cut off; full wording above. */}
              <text {...common} className="sm:hidden">{short[block]}</text>
              <text {...common} className="hidden sm:inline">{label}</text>
            </g>
          );
        })}
        {venues.map((venue, index) => {
          const points = (stability.mids[index] ?? []).map((value, k) => [x(positions[k] ?? k), y(value)] as const);
          if (!points.length) return null;
          const color = VENUE_COLORS[index % VENUE_COLORS.length];
          return (
            <g key={venue.address}>
              <path d={points.map(([px, py], k) => `${k === 0 ? "M" : "L"}${px.toFixed(1)},${py.toFixed(1)}`).join(" ")} fill="none" stroke={color} strokeWidth="1.6" />
              {points.map(([px, py], k) => {
                const wins = stability.leaders[k] === index;
                return <circle key={k} cx={px} cy={py} r={wins ? 4.5 : 2.5} fill={wins ? color : "#1c1e17"} stroke={color} strokeWidth="1.4" />;
              })}
            </g>
          );
        })}
      </svg>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
        {venues.map((venue, index) => (
          <span key={venue.address} className="inline-flex items-center gap-2 font-mono text-[11px] text-muted">
            <span className="inline-block h-2 w-2" style={{ background: VENUE_COLORS[index % VENUE_COLORS.length] }} />
            {venue.shortLabel}
          </span>
        ))}
      </div>
      <p className="mt-2 text-xs leading-relaxed text-muted">
        Filled dots mark the highest midpoint in that window. These are midpoint rankings from three short re-estimates
        {stability.spans?.[0] ? ` (${formatTs(stability.spans[0].start)} → ${formatTs(stability.spans[stability.spans.length - 1]!.end)})` : ""}, not definitive
        leaders and not confidence intervals: price discovery moves through the day.
      </p>
    </figure>
  );
}
