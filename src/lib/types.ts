export type WindowId = "1h" | "6h" | "24h";

export type DataSource = "coingecko" | "geckoterminal";

export type Resolution = {
  source: DataSource;
  timeframe: "second" | "minute";
  aggregate: number;
  barSeconds: number;
  /** Human label, e.g. "1s (CoinGecko Analyst)" or "1m (Public Fallback)". */
  label: string;
  probed: boolean;
};

export type TokenSummary = {
  mint: string;
  symbol: string;
  name: string;
  curated: boolean;
};

export type PoolSummary = {
  dex: string;
  dexLabel: string;
  address: string;
  name: string;
  baseMint: string;
  quoteMint: string;
  quoteSymbol: string;
  liquidityUsd: number;
  volume24hUsd: number;
};

export type OmittedPool = PoolSummary & {
  reason: "no_candles" | "missing_open" | "sparse_activity";
};

export type VenueResult = {
  dex: string;
  dexLabel: string;
  address: string;
  name: string;
  label: string;
  /** Unique across the venues of one map: the DEX name, plus quote and address when a DEX appears twice. */
  shortLabel: string;
  liquidityUsd: number;
  volume24hUsd: number;
  activity: number;
  isLo: number;
  isHi: number;
  isMid: number;
  isMidRaw: number;
  ggCs: number;
  leadScore: number;
  meanAbsSpreadBps: number;
  rank: number;
};

export type MoveEvent = {
  ts: number;
  returnBps: number;
  /** First of `leaderIndexes`. Only a winner when `simultaneous` is false. */
  leaderIndex: number;
  /** Every venue that moved on the earliest bar. */
  leaderIndexes: number[];
  /** Two or more venues moved inside the same bar, so the order is unresolved at this resolution. */
  simultaneous: boolean;
  leaderLabel: string;
  lagBars: Array<number | null>;
  lagSeconds: Array<number | null>;
};

export type MapSeries = {
  ts: number[];
  /** USD prices, venues × time, column order matches `venues`. */
  prices: number[][];
  /** Log-spread vs the reference venue, in basis points. */
  spreadsBps: number[][];
};

export type WindowCoverage = {
  /** Requested window, unix seconds. `requestedEnd` is the close of the last finished bar. */
  requestedStart: number;
  requestedEnd: number;
  /** Window the model actually used after trimming and overlap, unix seconds (end = close of last bar). */
  actualStart: number;
  actualEnd: number;
  expectedBars: number;
  bars: number;
  /** bars / expectedBars. */
  fraction: number;
};

export type IdentificationSummary = {
  identified: boolean;
  reason: string | null;
  alphaSingular: number[];
  omegaConditionInverse: number;
  trendScale: number;
  maxRelativeJitter: number;
  spreadAdf: number[];
};

export type MapMeta = {
  resolution: Resolution;
  window: WindowId;
  nObs: number;
  lags: number;
  nPerms: number;
  ggReliable: boolean;
  weakErrorCorrection: boolean;
  refAddress: string;
  boundWidth: number;
  caveat: string;
  coverage: WindowCoverage;
  identification: IdentificationSummary;
};

export type MapResponse = {
  gated: boolean;
  reason?: "needs_two_pools" | "inactive" | "short_sample" | "unstable" | "unidentified";
  message?: string;
  token: TokenSummary;
  pools: PoolSummary[];
  omitted?: OmittedPool[];
  /** Present on gates that happen after candles were read, so the UI can show what window was analysed. */
  coverage?: WindowCoverage;
  identification?: IdentificationSummary;
  venues: VenueResult[];
  status?: "leader" | "contested";
  pairwise?: {
    labels: string[];
    ll: number[][];
    lagBars: number[][];
    lagSeconds: number[][];
  };
  series?: MapSeries;
  events?: MoveEvent[];
  meta?: MapMeta;
};

export type TokensResponse = {
  tokens: TokenSummary[];
  resolution: Resolution;
};

export type TokenLookupResponse = {
  token: TokenSummary;
  poolCount: number;
  eligible: boolean;
  message: string | null;
  resolution: Resolution;
};

export type PoolsResponse = {
  token: TokenSummary;
  pools: PoolSummary[];
  gated: boolean;
  message: string | null;
  resolution: Resolution;
};
