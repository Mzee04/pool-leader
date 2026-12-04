import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Methodology · Pool Leader",
  description: "How Pool Leader estimates Hasbrouck information share, Gonzalo–Granger component share, and lead-lag across Solana pools.",
};

export default function MethodologyPage() {
  return (
    <article className="mx-auto w-full max-w-3xl px-5 pt-10">
      <p className="font-mono text-[11px] uppercase tracking-[0.22em] text-acid">Notes</p>
      <h1 className="mt-2 font-serif text-5xl leading-none">Methodology</h1>
      <p className="mt-4 text-lg leading-relaxed text-muted">
        Pool Leader asks a narrow question: when a Solana token trades in several DEX pools at once, which pool’s
        innovation becomes the common price? The answer is an information share, not a volume ranking.
      </p>

      <Section title="The sample">
        <p>
          For a mint we pull Solana pools from the CoinGecko Onchain API. With <code>COINGECKO_API_KEY</code> set, that
          is <code>pro-api.coingecko.com</code> and we probe <code>ohlcv/second?aggregate=1</code>. A 401, 403, or 429
          — or a missing key — falls back to the keyless GeckoTerminal API at one-minute bars. The badge on the map
          says which feed you are looking at.
        </p>
        <p>
          A pool enters the race only when the token is the base asset, liquidity and 24-hour volume are each above
          $20k, and the quote is a dollar stable or SOL. LST quotes such as bSOL, JitoSOL, and incentive tokens such
          as POLLY are dropped: their premium is not a tradable dollar spread. Pools that trade on fewer than half the
          bars are dropped too, so a forward-filled flat line cannot pretend to lead. At most six pools remain, ordered
          by liquidity. The deepest is the reference price. Fewer than two survivors and the page stops, rather than
          inventing a leader.
        </p>
      </Section>

      <Section title="VECM and the law of one price">
        <p>
          Log prices should not wander apart. The cointegrating relations are the spreads against the reference pool,
          β = [−1 | I]. With those spreads known, a vector error-correction model is
        </p>
        <p className="border-l border-acid/50 pl-4 font-serif text-xl italic">
          Δp<sub>t</sub> = α s<sub>t−1</sub> + Σ Γ<sub>j</sub> Δp<sub>t−j</sub> + ε<sub>t</sub>
        </p>
        <p>
          estimated by ordinary least squares, equation by equation, with no intercept. The lag is chosen by AIC from
          {" "}{"{1, 2, 3, 5, 8}"} and, on one-second data, out to 30 bars. Ω is the residual covariance.
        </p>
      </Section>

      <Section title="Hasbrouck information share">
        <p>
          The permanent shock is the piece of ε that moves the common efficient price. Its weights come from the left
          null vector α⊥ of the adjustment matrix (the last left singular vector). The long-run impact is the row
          vector ψ = α⊥′ / (α⊥′ Γ(1) 1), with Γ(1) = I − Σ Γ<sub>j</sub>.
        </p>
        <p>
          Hasbrouck’s information share gives each venue the fraction of Var(ψ ε) attributed to it by a Cholesky factor
          of Ω. That fraction depends on the ordering of venues. We evaluate every ordering when there are six or fewer
          pools (6! = 720) and report the minimum, the maximum, and the midpoint. These are ordering bounds, not
          confidence intervals: they say how much the answer depends on the arbitrary ordering, not how much it would move
          in another sample. Midpoints are renormalised so the
          scoreboard sums to 100%. A venue is the <em>Leader</em> when its lower bound sits strictly above the
          every other venue’s upper bound. Otherwise the race is <em>Contested</em>.
        </p>
        <p>
          Why one-second candles might matter: inside a one-minute bar the pools move together, Ω is strongly correlated,
          and the ordering bounds fan out. Our working hypothesis, following Hasbrouck (1995, 2003), is that at one second
          that contemporaneous correlation shrinks and the bounds narrow. It is a hypothesis, not a guarantee: some
          tokens may stay contested at any resolution. The map prints the mean width of the bounds so you can see which
          regime you are in.
        </p>
      </Section>

      <Section title="When no leader is named">
        <p>
          Shares are only shown when the model is identified. The map refuses to rank pools when any pool&rsquo;s price
          never moved in the window, when a spread against the reference does not mean-revert (augmented
          Dickey&ndash;Fuller, 1% level), when the adjustment matrix α is rank-deficient or near zero, when the residual
          covariance Ω is singular, or when a Cholesky factor would need more than a tiny ridge (10<sup>−8</sup> of the
          mean residual variance). In those cases any share would come from numerical fix-ups rather than trades, so the
          page says there is not enough evidence to name a leader.
        </p>
        <p>
          Every pool is read with one shared cutoff: the last fully closed bar. Pools are judged for activity over the
          whole requested window before their overlap is taken, and the page shows the window actually analysed. If the
          paid feed fails part-way, the whole panel is re-read from the public minute feed, so one analysis never mixes
          sources or resolutions.
        </p>
      </Section>

      <Section title="Gonzalo–Granger component share">
        <p>
          The component share is α⊥ normalised to sum to one: how much of the common trend each pool carries.
          Information share and component share answer different questions — variance contribution versus weight in the
          common factor — and they are shown side by side. A negative weight, or a loading that will not sum to one
          because error correction is weak, is marked unreliable. The ranking then follows the information-share
          midpoint only.
        </p>
      </Section>

      <Section title="Cross-correlation lead-lag">
        <p>
          Standardised returns give a model-free check. ρ<sub>ij</sub>(k) is the correlation of venue i now with venue
          j shifted by k bars, out to 5 bars on minute data and 30 bars on one-second data. The signed score sums the
          squared positive-lag correlations in each direction. Positive means i leads j. The heatmap’s large figure is
          the lag of the strongest correlation, already converted to seconds or minutes. The “who moved first” tape is
          the same idea on single jumps: around each large return, the pool that first prints 40% of that move is the
          one that repriced. If several pools cross on the same bar, the replay reports a simultaneous move whose order
          is unresolved at that resolution.
        </p>
      </Section>

      <Section title="Reporting rules added for transparency">
        <p>
          <strong>Weak correlations.</strong> A heatmap lag is shown only when |ρ| at that lag is at least the larger of
          0.05 and 2/√N, the approximate 95% band for white noise with N returns. Below that the cell says “weak” and
          shows ρ instead of a lag.
        </p>
        <p>
          <strong>Sampling variability.</strong> The bars are cut into three contiguous sub-windows and the model is
          re-estimated on each. The spread of those midpoints is a rough read on how much the share moved through the
          window. It is not a confidence interval, and it is separate from the ordering bounds.
        </p>
        <p>
          <strong>Coverage.</strong> Grid coverage counts rows on the time grid. Traded-bar coverage (Activity) counts
          bars with at least one trade; the rest carry the last close forward and are reported as stale.
        </p>
        <p>
          <strong>Replay states.</strong> “Traded, below threshold” means the pool printed in the event window but never
          moved 40% of the trigger jump on one bar. “No trade in window” means it printed nothing there.
        </p>
        <p>
          <strong>Summary sentence.</strong> The headline compares the liquidity ranking with the information-share
          ranking using the numbers on the page. When the leader’s bounds overlap any rival, it is described as first on
          the midpoint, never as the winner.
        </p>
      </Section>

      <Section title="Resolution Challenge">
        <p>
          With the Analyst key, the challenge reads the last finished hour of 1-second candles for every eligible pool,
          fixes the pool set by the same 1-second activity rule as the map, and re-buckets those same candles into 15-
          and 60-second bars (last close, summed volume). The model is fitted at each size on identical pools and
          timestamps, and the page reports shares, ordering bounds, status, ranks, and the change in mean bound width.
          If a resolution fails a gate, that failure is the result shown. Runs are cached for ten minutes and rate
          limited per client so the Analyst quota cannot be drained.
        </p>
      </Section>

      <Section title="What this is not">
        <p>
          SOL-quoted pools inherit SOL/USD noise, so a SOL pair can look like its own venue even when the token’s dollar
          price did not change. One window is one window — the header shows the bar count. Stale prints are filtered,
          not filled into a false lead. Nothing here is a forecast or a recommendation to trade.
        </p>
        <p>Data by CoinGecko API.</p>
      </Section>
    </article>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-10">
      <h2 className="font-serif text-3xl">{title}</h2>
      <div className="mt-3 space-y-3 text-base leading-relaxed text-paper/90">{children}</div>
    </section>
  );
}
