import { LeadershipOverTime } from "@/components/LeadershipOverTime";
import { formatShare } from "@/lib/format";
import type { MapResponse } from "@/lib/types";

/** Model diagnostics, sub-window stability, and data limitations. */
export function Diagnostics({ map }: { map: MapResponse }) {
  const meta = map.meta;
  if (!meta) return null;
  const checks = meta.checks ?? [];
  const stability = meta.stability;
  const venues = map.venues;
  const quotes = [...new Set(venues.map((venue) => venue.quoteSymbol).filter(Boolean))];
  const solQuoted = venues.some((venue) => venue.quoteSymbol === "SOL");

  return (
    <div className="grid gap-8 lg:grid-cols-2">
      <div>
        <h3 className="font-mono text-[11px] uppercase tracking-[0.16em] text-muted">Model checks</h3>
        <ul className="mt-2 divide-y divide-paper/10">
          {checks.map((check) => (
            <li key={check.id} className="grid grid-cols-[1.25rem_1fr] gap-2 py-2" title={check.note}>
              <span className={`font-mono text-sm ${check.pass ? "text-sea" : "text-amber"}`} aria-label={check.pass ? "passed" : "flagged"}>
                {check.pass ? "✓" : "!"}
              </span>
              <div>
                <p className="text-sm text-paper">{check.label}</p>
                <p className="font-mono text-[11px] text-muted">{check.value}</p>
                <p className="mt-0.5 text-xs text-muted/80">{check.note}</p>
              </div>
            </li>
          ))}
        </ul>
      </div>

      <div>
        <h3 className="font-mono text-[11px] uppercase tracking-[0.16em] text-muted">Sampling variability (sub-windows)</h3>
        {stability && stability.spread ? (
          <>
            <table className="mt-2 w-full border-collapse text-left font-mono text-xs">
              <caption className="sr-only">Information-share midpoint re-estimated on contiguous sub-windows</caption>
              <thead>
                <tr className="text-muted">
                  <th className="py-1 pr-2 font-medium">Pool</th>
                  <th className="py-1 pr-2 font-medium">Full</th>
                  <th className="py-1 pr-2 font-medium">Sub-windows</th>
                  <th className="py-1 font-medium">SD</th>
                </tr>
              </thead>
              <tbody>
                {venues.map((venue, index) => (
                  <tr key={venue.address} className="border-t border-paper/10">
                    <td className="py-1.5 pr-2 text-paper">{venue.shortLabel}</td>
                    <td className="py-1.5 pr-2 text-acid">{formatShare(venue.isMid)}</td>
                    <td className="py-1.5 pr-2">{(stability.mids[index] ?? []).map((mid) => formatShare(mid)).join(" · ")}</td>
                    <td className="py-1.5">{(((stability.spread?.[index]?.sd ?? 0) * 100).toFixed(1))} pp</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="mt-5">
              <LeadershipOverTime stability={stability} venues={venues} />
            </div>
            <p className="mt-4 text-xs leading-relaxed text-muted">
              The {meta.nObs.toLocaleString("en-US")} bars were cut into {stability.blocks} contiguous windows of{" "}
              {stability.barsPerBlock.toLocaleString("en-US")} bars and re-estimated; {stability.identified} of {stability.blocks} were
              identified. Wide dispersion means the share moved through the window. This is a rough read on sampling
              variability, not a confidence interval, and it is separate from the ordering bounds.
            </p>
          </>
        ) : (
          <p className="mt-2 text-sm text-muted">
            {stability
              ? `Only ${stability.identified} of ${stability.blocks} sub-windows could be estimated, so no sampling-variability read is shown.`
              : "Not available for this analysis."}
          </p>
        )}

        <h3 className="mt-6 font-mono text-[11px] uppercase tracking-[0.16em] text-muted">Coverage and limitations</h3>
        <ul className="mt-2 space-y-2 text-sm leading-relaxed text-muted">
          <li>
            <span className="text-paper">Grid coverage {formatShare(meta.coverage.fraction)}</span> means the time grid had a row for{" "}
            {meta.coverage.bars.toLocaleString("en-US")} of {meta.coverage.expectedBars.toLocaleString("en-US")} expected bars. It is not trading
            activity. <span className="text-paper">Traded-bar coverage</span> per pool:{" "}
            {venues.map((venue) => `${venue.shortLabel} ${formatShare(venue.activity)}`).join(" · ")}.
          </li>
          <li>
            <span className="text-paper">Stale prices:</span>{" "}
            {meta.staleShare !== undefined ? `${formatShare(meta.staleShare)} of pool-bars carry the last close forward` : "Some bars carry the last close forward"}
            {meta.zeroVolumeShare !== undefined && meta.missingShare !== undefined
              ? `: ${formatShare(meta.zeroVolumeShare)} are confirmed zero-volume candles and ${formatShare(meta.missingShare)} have no candle record at all (possibly delayed indexing or an upstream gap, so not proof of no trade)`
              : ""}
            . A carried price cannot lead, so quiet pools are mechanically pushed toward lagging.
          </li>
          <li>
            <span className="text-paper">Quote currency:</span> pools quote in {quotes.length ? quotes.join(", ") : "USD or SOL"}; CoinGecko
            converts every close to USD.{" "}
            {solQuoted
              ? "SOL-quoted pools also carry SOL/USD conversion noise, which can look like price discovery that is really in SOL."
              : "All pools in this race are USD-stable quoted."}
          </li>
          <li>
            <span className="text-paper">Ordering bounds vs confidence intervals:</span> bounds come from re-ordering the Cholesky
            factor ({meta.nPerms} orderings) on one fitted model. Sampling uncertainty is the sub-window read above.
            {meta.lagSelection
              ? ` The VECM lag (${meta.lags}) was chosen by AIC with ${meta.lagSelection.candidates.length} candidates fitted on the same ${meta.lagSelection.commonRows.toLocaleString("en-US")} rows.`
              : ""}
          </li>
        </ul>
      </div>
    </div>
  );
}
