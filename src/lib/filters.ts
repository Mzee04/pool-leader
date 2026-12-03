import {
  MAX_VENUES,
  MIN_LIQUIDITY_USD,
  MIN_VOLUME_24H_USD,
  quoteIsComparable,
  resolvedQuoteSymbol,
} from "./tokens";

export type RawPool = {
  dex: string;
  address: string;
  name: string;
  baseMint: string;
  quoteMint: string;
  liquidityUsd: number;
  volume24hUsd: number;
};

export type SelectedPools = {
  pools: RawPool[];
  /** Liquid pools after the quote filter, before the venue cap. */
  eligible: number;
};

/**
 * Keep pools where the tracked mint is the base, liquidity and 24h volume clear
 * $20k, and the quote is a USD stable or SOL. LST / exotic quotes are dropped.
 * At most six pools are kept, preferring 24h volume so a busy prop AMM is not
 * crowded out by a deeper but quiet book. The map then sets the reference
 * price to the most liquid pool in that set. Six venues is the point at which
 * every Cholesky ordering is still enumerated.
 */
export function selectPools(raw: RawPool[], tokenMint: string): SelectedPools {
  const eligible = raw.filter((pool) => {
    if (!pool.address || pool.baseMint !== tokenMint) return false;
    if (!(pool.liquidityUsd >= MIN_LIQUIDITY_USD)) return false;
    if (!(pool.volume24hUsd >= MIN_VOLUME_24H_USD)) return false;
    return quoteIsComparable(pool.name, pool.quoteMint, tokenMint);
  });
  const pools = eligible
    .slice()
    .sort((a, b) => b.volume24hUsd - a.volume24hUsd || b.liquidityUsd - a.liquidityUsd)
    .slice(0, MAX_VENUES);
  return { pools, eligible: eligible.length };
}

export function describeQuote(pool: RawPool): string {
  return resolvedQuoteSymbol(pool.name, pool.quoteMint);
}
