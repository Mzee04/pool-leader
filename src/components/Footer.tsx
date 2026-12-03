import Link from "next/link";

export function Footer() {
  return (
    <footer className="mx-auto mt-16 w-full max-w-6xl px-5 pb-10 text-sm text-muted">
      <div className="rule mb-5" />
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="font-serif text-base text-paper">
            Data by{" "}
            <a
              className="underline decoration-acid/60 underline-offset-4 hover:text-acid"
              href="https://www.coingecko.com/en/api"
            >
              CoinGecko API
            </a>
          </p>
          <p className="mt-1 max-w-xl leading-relaxed">
            Solana DEX pool and trade prints from PumpSwap, Raydium, Orca, Meteora, HumidiFi, ZeroFi, and
            PancakeSwap. Prices are descriptive, not a trading signal.
          </p>
        </div>
        <div className="flex gap-5 font-mono text-xs uppercase tracking-[0.16em]">
          <Link className="hover:text-paper" href="/methodology">
            Methodology
          </Link>
          <a className="hover:text-paper" href="https://www.coingecko.com/en/api">
            Attribution
          </a>
        </div>
      </div>
    </footer>
  );
}
