/** Public explorers for a Solana pool account. Addresses are base58, so no escaping is needed. */
export function solscanAccount(address: string): string {
  return `https://solscan.io/account/${address}`;
}

export function geckoTerminalPool(address: string): string {
  return `https://www.geckoterminal.com/solana/pools/${address}`;
}

/** Plain-language definitions shared by column headers and the glossary. */
export const GLOSSARY = {
  isMid:
    "IS mid: the pool's Hasbrouck information share, the fraction of the permanent price change it accounts for. Midpoint of the ordering bounds, normalized so all pools sum to 100%.",
  bounds:
    "Ordering bounds: the lowest and highest share across every Cholesky ordering of the pools, divided by the same factor as the midpoint so the headline share always sits between them. They show how much the answer depends on an arbitrary ordering choice. They are not a confidence interval.",
  ggCs:
    "GG CS: Gonzalo–Granger component share, the weight of each pool in the common efficient price. A second, ordering-free view; unreliable when error correction is weak.",
  lead:
    "Lead: mean signed lead-lag score from return cross-correlations. Positive means this pool's moves tend to come before the others'.",
  activity: "Activity: share of bars on which the pool printed at least one trade. The rest carry the last close forward.",
  liquidity: "Liquidity: pool reserve value in USD as reported by CoinGecko.",
  spread: "|Spread|: mean absolute log price gap to the reference pool (the deepest one), in basis points.",
} as const;
