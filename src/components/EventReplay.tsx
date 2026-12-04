import { formatLag, formatTs } from "@/lib/format";
import type { MoveEvent, VenueResult } from "@/lib/types";

export function EventReplay({ events, venues }: { events: MoveEvent[]; venues: VenueResult[] }) {
  if (!events.length) {
    return <p className="text-sm text-muted">No distinct jumps in this window.</p>;
  }
  return (
    <ol className="divide-y divide-paper/10">
      {events.map((event) => {
        const positive = event.returnBps >= 0;
        return (
          <li key={`${event.ts}-${event.leaderIndex}`} className="grid gap-3 py-4 sm:grid-cols-[180px_1fr]">
            <div>
              <p className="font-mono text-xs text-muted">{formatTs(event.ts)}</p>
              <p className={`mt-1 font-mono text-lg ${positive ? "text-sea" : "text-rose"}`}>
                {positive ? "+" : "−"}
                {Math.abs(event.returnBps).toFixed(1)} bp
              </p>
            </div>
            <div>
              {event.simultaneous ? (
                <p className="font-serif text-lg">
                  Simultaneous: order unresolved at this resolution
                  <span className="block font-mono text-xs text-muted">
                    {(event.leaderIndexes ?? []).map((index) => venues[index]?.shortLabel ?? "A pool").join(" · ")} moved in
                    the same candle
                  </span>
                </p>
              ) : (
                <p className="font-serif text-lg">
                  {venues[event.leaderIndex]?.shortLabel ?? "A pool"} repriced first
                </p>
              )}
              <ul className="mt-2 flex flex-wrap gap-2">
                {venues.map((venue, index) => {
                  const lag = event.lagSeconds[index];
                  const missing = lag === null || lag === undefined;
                  const first = (event.leaderIndexes ?? [event.leaderIndex]).includes(index);
                  return (
                    <li
                      key={venue.address}
                      className={`border px-2 py-1 font-mono text-[11px] ${
                        first ? "border-acid/70 text-acid" : "border-paper/15 text-muted"
                      }`}
                    >
                      {venue.shortLabel} {missing ? "no print" : formatLag(lag)}
                    </li>
                  );
                })}
              </ul>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
