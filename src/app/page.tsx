import type { Metadata } from "next";

import { Dashboard } from "@/components/Dashboard";
import { isWindowId } from "@/lib/sampling";
import { CURATED_TOKENS, curatedByMint, isSolanaMint } from "@/lib/tokens";

type Search = { token?: string; window?: string };

export async function generateMetadata({ searchParams }: { searchParams: Promise<Search> }): Promise<Metadata> {
  const params = await searchParams;
  const token = params.token && isSolanaMint(params.token) ? params.token : CURATED_TOKENS[0]!.mint;
  const windowId = isWindowId(params.window) ? params.window : "6h";
  const symbol = curatedByMint(token)?.symbol ?? `${token.slice(0, 4)}…`;
  return {
    title: `${symbol} price discovery · Pool Leader`,
    description: `Hasbrouck information share for ${symbol} across Solana DEX pools, from CoinGecko on-chain candles.`,
    openGraph: {
      title: `${symbol} · Pool Leader`,
      description: "Which pool moves this Solana price first?",
      images: [`/api/og?token=${token}&window=${windowId}`],
    },
  };
}

export default async function Page({ searchParams }: { searchParams: Promise<Search> }) {
  const params = await searchParams;
  return <Dashboard initialMint={params.token} initialWindow={params.window} />;
}
