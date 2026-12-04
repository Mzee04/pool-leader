import { Hint } from "@/components/Hint";
import { Tip } from "@/components/Tip";
import { formatShare, formatSigned, formatUsd } from "@/lib/format";
import { activityTip, boundsTip, ggTip, isMidTip, leadTip, liquidityTip, spreadTip } from "@/lib/tooltips";
import { GLOSSARY, geckoTerminalPool, solscanAccount } from "@/lib/links";
import type { VenueResult } from "@/lib/types";

function Whisker({ lo, hi, mid }: { lo: number; hi: number; mid: number }) {
  const x = (value: number) => Math.min(100, Math.max(0, value * 100));
  return (
    <svg viewBox="0 0 100 18" className="h-5 w-full" aria-hidden>
      <line x1="0" x2="100" y1="9" y2="9" stroke="rgba(231,225,209,0.16)" strokeWidth="1" />
      <line x1={x(lo)} x2={x(hi)} y1="9" y2="9" stroke="#d6ff4a" strokeWidth="2" />
      <line x1={x(lo)} x2={x(lo)} y1="4" y2="14" stroke="#d6ff4a" strokeWidth="1.4" />
      <line x1={x(hi)} x2={x(hi)} y1="4" y2="14" stroke="#d6ff4a" strokeWidth="1.4" />
      <circle cx={x(mid)} cy="9" r="2.6" fill="#e7e1d1" />
    </svg>
  );
}

export function Scoreboard({
  venues,
  status,
  ggReliable,
  boundScale,
  refAddress,
}: {
  venues: VenueResult[];
  status: "leader" | "contested";
  ggReliable: boolean;
  /** Sum of raw bound midpoints, the shared divisor. */
  boundScale?: number;
  refAddress: string;
}) {
  const ordered = venues.slice().sort((a, b) => a.rank - b.rank);
  return (
    <div className="overflow-x-auto tape-scroll">
      <table className="w-full min-w-[860px] border-collapse text-left">
        <caption className="sr-only">Venue leader scoreboard ranked by normalized Hasbrouck information share</caption>
        <thead>
          <tr className="font-mono text-[11px] uppercase tracking-[0.16em] text-muted">
            <th className="sticky left-0 z-20 w-14 min-w-14 bg-ink py-2 pr-2 font-medium">#</th>
            <th className="sticky left-14 z-20 min-w-40 bg-ink py-2 pr-3 font-medium">Venue</th>
            <th className="py-2 pr-3 font-medium"><Hint label="IS mid" text={GLOSSARY.isMid} /></th>
            <th className="w-40 py-2 pr-3 font-medium"><Hint label="Ordering bounds" text={GLOSSARY.bounds} /></th>
            <th className="py-2 pr-3 font-medium"><Hint label="GG CS" text={GLOSSARY.ggCs} /></th>
            <th className="py-2 pr-3 font-medium"><Hint label="Lead" text={GLOSSARY.lead} /></th>
            <th className="py-2 pr-3 font-medium"><Hint label="Activity" text={GLOSSARY.activity} /></th>
            <th className="py-2 pr-3 font-medium"><Hint label="Liquidity" text={GLOSSARY.liquidity} /></th>
            <th className="py-2 font-medium"><Hint label="|Spread|" text={GLOSSARY.spread} /></th>
          </tr>
        </thead>
        <tbody>
          {ordered.map((venue) => {
            const top = venue.rank === 1;
            return (
              <tr key={venue.address} className="border-t border-paper/10 align-top">
                <td className="sticky left-0 z-20 w-14 min-w-14 bg-ink py-4 pr-2 font-serif text-2xl text-paper/80">
                  {String(venue.rank).padStart(2, "0")}
                </td>
                <td className="sticky left-14 z-20 min-w-40 bg-ink py-4 pr-4 shadow-[8px_0_12px_-12px_rgba(0,0,0,0.8)]">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-serif text-xl">{venue.shortLabel}</span>
                    {top ? (
                      <span
                        className={`border px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-[0.16em] ${
                          status === "leader"
                            ? "border-acid/70 text-acid"
                            : "border-amber/70 text-amber"
                        }`}
                      >
                        {status === "leader" ? "Leader" : "Contested"}
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-1 font-mono text-xs text-muted">
                    {venue.name} ·{" "}
                    <a
                      href={solscanAccount(venue.address)}
                      target="_blank"
                      rel="noreferrer"
                      className="underline decoration-paper/30 underline-offset-2 hover:text-paper"
                      title={`${venue.address} on Solscan`}
                    >
                      {venue.address.slice(0, 4)}…{venue.address.slice(-4)}
                    </a>{" "}
                    ·{" "}
                    <a
                      href={geckoTerminalPool(venue.address)}
                      target="_blank"
                      rel="noreferrer"
                      className="underline decoration-paper/30 underline-offset-2 hover:text-paper"
                      title="Pool page on GeckoTerminal"
                    >
                      chart
                    </a>
                  </p>
                </td>
                <td className="py-4 pr-3 font-mono text-lg text-acid">
                  <Tip text={isMidTip(venue)}>{formatShare(venue.isMid)}</Tip>
                </td>
                <td className="py-4 pr-3">
                  <Tip as="div" text={boundsTip(venue)}>
                    <Whisker lo={venue.isLo} hi={venue.isHi} mid={venue.isMid} />
                    <p className="mt-1 font-mono text-[11px] text-muted">
                      {formatShare(venue.isLo)} – {formatShare(venue.isHi)}
                    </p>
                  </Tip>
                </td>
                <td className={`py-4 pr-3 font-mono ${venue.ggCs < 0 ? "text-rose" : "text-paper"}`}>
                  <Tip text={ggTip(venue, ggReliable)}>
                    {formatSigned(venue.ggCs, 2).replace("+", "")}
                    {!ggReliable ? <span className="text-amber"> †</span> : null}
                  </Tip>
                </td>
                <td className={`py-4 pr-3 font-mono ${venue.leadScore >= 0 ? "text-sea" : "text-rose"}`}>
                  <Tip text={leadTip(venue)}>{formatSigned(venue.leadScore, 2)}</Tip>
                </td>
                <td className="py-4 pr-3 font-mono">
                  <Tip text={activityTip(venue)}>{formatShare(venue.activity)}</Tip>
                </td>
                <td className="py-4 pr-3 font-mono">
                  <Tip text={liquidityTip(venue)}>{formatUsd(venue.liquidityUsd)}</Tip>
                </td>
                <td className="py-4 font-mono">
                  <Tip text={spreadTip(venue, venue.address === refAddress)}>
                    {venue.address === refAddress ? "ref" : `${venue.meanAbsSpreadBps.toFixed(1)} bp`}
                  </Tip>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <details className="mt-4 max-w-3xl border-t border-paper/10 pt-3 text-sm text-muted">
        <summary className="cursor-pointer font-mono text-[11px] uppercase tracking-[0.16em] hover:text-paper">
          What the columns mean
        </summary>
        <dl className="mt-3 space-y-2">
          {Object.values(GLOSSARY).map((text) => {
            const [term, ...rest] = text.split(": ");
            return (
              <div key={term}>
                <dt className="inline font-mono text-xs text-paper">{term}</dt>
                <dd className="inline"> — {rest.join(": ")}</dd>
              </div>
            );
          })}
        </dl>
      </details>
      <p className="mt-3 max-w-3xl text-xs text-muted">
        Ordering bounds are the minimum and maximum Hasbrouck share across every Cholesky ordering of the pools. The
        shares and bounds are divided by the same factor (the sum of the pools’ raw midpoints{boundScale ? `, ${(boundScale * 100).toFixed(1)}% here` : ""}) so they sum to 100% and the headline share sits inside its bounds; raw bounds are in the JSON and CSV exports. They
        measure ordering ambiguity, not sampling uncertainty, and are not confidence intervals.
      </p>
      {!ggReliable ? (
        <p className="mt-3 max-w-3xl text-sm text-amber">
          † Gonzalo–Granger weights are unreliable here (a negative share, or weak error correction). The ranking uses
          the normalized Hasbrouck midpoint.
        </p>
      ) : null}
    </div>
  );
}
