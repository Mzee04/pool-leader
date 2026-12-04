import { formatLag, formatSigned } from "@/lib/format";
import type { VenueResult } from "@/lib/types";

export function Heatmap({
  venues,
  ll,
  lagSeconds,
}: {
  venues: VenueResult[];
  ll: number[][];
  lagSeconds: number[][];
}) {
  const order = venues
    .map((venue, index) => ({ venue, index }))
    .sort((a, b) => a.venue.rank - b.venue.rank);
  let max = 0;
  for (const row of ll) {
    for (const value of row) max = Math.max(max, Math.abs(value));
  }

  const color = (value: number) => {
    if (!(max > 0)) return "transparent";
    const t = Math.max(-1, Math.min(1, value / max));
    if (Math.abs(t) < 0.02) return "rgba(231,225,209,0.04)";
    return t > 0 ? `rgba(214,255,74,${0.14 + t * 0.62})` : `rgba(224,122,106,${0.14 + -t * 0.62})`;
  };

  return (
    <div className="overflow-x-auto tape-scroll">
      <table className="w-full min-w-[520px] border-collapse text-center">
        <caption className="sr-only">
          Pairwise lead-lag. A positive lag means the row venue repriced before the column venue.
        </caption>
        <thead>
          <tr>
            <th className="p-2" />
            {order.map(({ venue }) => (
              <th key={venue.address} className="p-2 font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-muted">
                {venue.shortLabel}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {order.map(({ venue, index: row }) => (
            <tr key={venue.address}>
              <th className="p-2 pr-3 text-left font-serif text-base font-medium">{venue.shortLabel}</th>
              {order.map(({ index: col, venue: other }) => {
                const same = row === col;
                const lag = lagSeconds[row]?.[col] ?? 0;
                const score = ll[row]?.[col] ?? 0;
                return (
                  <td key={other.address} className="p-1">
                    <div
                      className="flex min-h-14 flex-col items-center justify-center px-1 py-2 font-mono text-xs"
                      style={{ background: same ? "transparent" : color(score) }}
                      title={
                        same
                          ? venue.shortLabel
                          : `${venue.shortLabel} vs ${other.shortLabel}: lag ${formatLag(lag)}, score ${formatSigned(score, 3)}`
                      }
                    >
                      {same ? (
                        <span className="text-muted">·</span>
                      ) : (
                        <>
                          <span className="text-sm text-paper">{formatLag(lag)}</span>
                          <span className="text-[10px] text-paper/70">{formatSigned(score, 2)}</span>
                        </>
                      )}
                    </div>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-3 text-sm text-muted">
        Each cell is the row venue against the column venue. The large figure is the lag of their strongest
        cross-correlation (positive: the row venue moved first). 0s means that peak is inside the same bar, which is
        common on one-minute candles. The small figure is the signed lead-lag score.
      </p>
    </div>
  );
}
