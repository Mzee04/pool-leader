import { formatShare } from "@/lib/format";
import { buildInsight, formatMultiple } from "@/lib/insight";
import type { MapResponse } from "@/lib/types";

function Stat({ label, value, sub, tone = "paper" }: { label: string; value: string; sub?: string; tone?: "paper" | "acid" | "amber" }) {
  const color = tone === "acid" ? "text-acid" : tone === "amber" ? "text-amber" : "text-paper";
  return (
    <div className="border-t border-paper/10 pt-3">
      <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-muted">{label}</p>
      <p className={`mt-1 font-serif text-3xl leading-none ${color}`}>{value}</p>
      {sub ? <p className="mt-1 font-mono text-[11px] text-muted">{sub}</p> : null}
    </div>
  );
}

/** Executive summary generated from the map's own numbers. Sits above the scoreboard. */
export function Insight({ map, symbol }: { map: MapResponse; symbol: string }) {
  const meta = map.meta;
  if (!meta) return null;
  const status = map.status ?? "contested";
  const insight = buildInsight({ venues: map.venues, status, symbol, checks: meta.checks });
  if (!insight) return null;
  const reference = map.venues.find((venue) => venue.address === meta.refAddress);
  const checks = meta.checks ?? [];
  const passed = checks.filter((check) => check.pass).length;
  const contested = status === "contested";
  const listed = map.pools.length;

  return (
    <section aria-labelledby="insight-title" className="border border-paper/10 bg-panel/60 p-5 sm:p-6">
      <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-acid">
        Market discovery / {symbol} · {meta.window.toUpperCase()}
      </p>
      <h2 id="insight-title" className="mt-2 max-w-3xl font-serif text-3xl leading-tight sm:text-4xl">
        {insight.headline}
      </h2>
      <div className="mt-3 max-w-3xl space-y-2 text-base leading-relaxed text-paper/85">
        {insight.sentences.map((sentence) => (
          <p key={sentence}>{sentence}</p>
        ))}
      </div>
      <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat
          label="Highest estimated share"
          value={formatShare(insight.leader.mid)}
          sub={`${insight.leader.label} · bounds ${formatShare(insight.leader.lo)}–${formatShare(insight.leader.hi)}`}
          tone="acid"
        />
        <Stat
          label="Market status"
          value={contested ? "Contested" : "Leader"}
          sub={contested ? "Top pool's bounds overlap a rival" : "Top pool's bounds clear the field"}
          tone={contested ? "amber" : "acid"}
        />
        <Stat
          label="Liquidity vs discovery"
          value={`${insight.rankAgreement.same}/${insight.rankAgreement.total}`}
          sub={
            insight.deepest.multiple !== null
              ? `pools ranked as liquidity predicts · deepest pool is ${formatMultiple(insight.deepest.multiple)} the #1 by liquidity`
              : "pools ranked as liquidity predicts"
          }
        />
        <Stat
          label="Model checks"
          value={checks.length ? `${passed}/${checks.length}` : "—"}
          sub={insight.quality.pass ? "all passed" : `flagged: ${insight.quality.failed.join(", ")}`}
          tone={insight.quality.pass ? "paper" : "amber"}
        />
      </div>
      <p className="mt-4 font-mono text-[11px] text-muted">
        {meta.resolution.label} · {meta.nObs.toLocaleString("en-US")} bars · {map.venues.length}/{listed} listed pools in the race ·
        reference {reference?.shortLabel ?? meta.refAddress.slice(0, 4)} (deepest) · Data by CoinGecko API
      </p>
    </section>
  );
}
