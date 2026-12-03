import type { TokenSummary } from "./types";

export const SOL_MINT = "So11111111111111111111111111111111111111112";

export const CURATED_TOKENS: TokenSummary[] = [
  {
    mint: "pumpCmXqMfrsAkQ5r49WcJnRayYRqmXz6ae8H7H9Dfn",
    symbol: "PUMP",
    name: "Pump",
    curated: true,
  },
  {
    mint: SOL_MINT,
    symbol: "SOL",
    name: "Solana",
    curated: true,
  },
  {
    mint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN",
    symbol: "JUP",
    name: "Jupiter",
    curated: true,
  },
  {
    mint: "2zMMhcVQEXDtdE6vsFS7S7D5oUodfJHE8vd1gnBouauv",
    symbol: "PENGU",
    name: "Pudgy Penguins",
    curated: true,
  },
  {
    mint: "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R",
    symbol: "RAY",
    name: "Raydium",
    curated: true,
  },
];

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]+$/;

export function isSolanaMint(value: string): boolean {
  return value.length >= 32 && value.length <= 44 && BASE58.test(value);
}

export function curatedByMint(mint: string): TokenSummary | undefined {
  return CURATED_TOKENS.find((token) => token.mint === mint);
}

export const DEX_LABELS: Record<string, string> = {
  pumpswap: "PumpSwap",
  raydium: "Raydium",
  "raydium-clmm": "Raydium CLMM",
  orca: "Orca",
  meteora: "Meteora",
  "meteora-damm-v2": "Meteora DAMM",
  humidifi: "HumidiFi",
  zerofi: "ZeroFi",
  "pancakeswap-v3-solana": "PancakeSwap",
  "pump-fun": "Pump.fun",
  "letsbonk-fun": "LetsBonk",
};

export function dexLabel(dex: string): string {
  if (DEX_LABELS[dex]) return DEX_LABELS[dex];
  return dex
    .split(/[-_]/g)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export const VENUE_COLORS = ["#d6ff4a", "#9ec1ff", "#ffb086", "#d7b4f3", "#7ee0c6", "#f2d16b"];

export const MIN_LIQUIDITY_USD = 20_000;
export const MIN_VOLUME_24H_USD = 20_000;
export const MAX_VENUES = 6;
export const MIN_ACTIVE_FRAC = 0.5;
export const MIN_OBS = 40;

const ALLOWED_QUOTES = new Set(["USDC", "USDT", "USD1", "PYUSD", "USDH", "UXD", "USDS", "SOL", "WSOL"]);

const QUOTE_MINT_SYMBOL: Record<string, string> = {
  EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: "USDC",
  Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: "USDT",
  USD1ttGY1N17NEEHLmELoaybftRBUSErhqYiQzvEmuB: "USD1",
  "2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo": "PYUSD",
  [SOL_MINT]: "SOL",
};

/** LST and other non-numeraire quotes that embed a premium rather than a dollar price. */
const LST_QUOTES = new Set([
  "BSOL",
  "JITOSOL",
  "MSOL",
  "JSOL",
  "JUPSOL",
  "VSOL",
  "BNSOL",
  "HUBSOL",
  "PICOSOL",
  "STSOL",
  "DSOL",
  "HSOL",
  "INF",
  "POLLY",
  "BBSOL",
  "BONKSOL",
  "COMPASSSOL",
  "LAINESOL",
  "CLOCKSOL",
  "NANSOL",
  "STRONGSOL",
  "EDGESOL",
  "PSOL",
  "JITO",
  "WBETH",
]);

export function quoteSymbolFromName(name: string): string {
  const parts = name.split("/");
  if (parts.length < 2) return "";
  const right = parts[parts.length - 1]?.trim() ?? "";
  const first = right.split(/\s+/)[0] ?? "";
  return first.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
}

export function resolvedQuoteSymbol(name: string, quoteMint: string): string {
  return quoteSymbolFromName(name) || QUOTE_MINT_SYMBOL[quoteMint] || "";
}

export function quoteIsComparable(name: string, quoteMint: string, baseMint: string): boolean {
  const symbol = resolvedQuoteSymbol(name, quoteMint);
  if (!symbol || LST_QUOTES.has(symbol) || !ALLOWED_QUOTES.has(symbol)) return false;
  if (baseMint === SOL_MINT && (symbol === "SOL" || symbol === "WSOL")) return false;
  return true;
}
