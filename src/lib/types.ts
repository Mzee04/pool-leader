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
  /** "DEX · pair", with a short address suffix when another pool of this token reads the same. Unique per token. */
  displayName?: string;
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
  /** Same as `PoolSummary.displayName`. */
  displayName?: string;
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
  /** Raw (unnormalised) ordering bounds. `isLo`/`isHi` are these divided by the sum of raw midpoints, like `isMid`. */
  isLoRaw?: number;
  isHiRaw?: number;
  ggCs: number;
  leadScore: number;
  meanAbsSpreadBps: number;
  rank: number;
  /** Quote side of the pool as described by the filters (e.g. SOL, USDC). */
  quoteSymbol?: string;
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
  /** Detection threshold, bp: a venue "moved" on the first bar whose same-direction return reached this. */
  thresholdBps?: number;
  direction?: 1 | -1;
  /** Bar-close timestamps of the replay window (unix seconds), aligned with `path` columns. */
  windowTs?: number[];
  /** Per venue, cumulative move in bp from the first bar of the replay window. */
  path?: number[][];
  /** Per venue: cleared the threshold, traded but stayed below it, or printed nothing in the window. */
  states?: Array<"crossed" | "below_threshold" | "no_trade" | "missing_data">;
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

export type SubsampleStability = {
  /** Contiguous sub-windows the sample was cut into. */
  blocks: number;
  barsPerBlock: number;
  /** Sub-windows where the model was identified and stable. */
  identified: number;
  /** Per venue (column order of `venues`), normalized IS midpoint in each identified block. */
  mids: number[][];
  /** Per venue: min, max, and standard deviation of the block midpoints. Null when fewer than two blocks identified. */
  spread: Array<{ min: number; max: number; sd: number }> | null;
  /** Per identified block, the venue index ranked first. */
  leaders: number[];
  /** For each identified block, its position among the `blocks` windows. */
  blockIndexes?: number[];
  /** Time span of every block, unix seconds (end = close of its last bar). */
  spans?: Array<{ start: number; end: number }>;
};

export type ModelCheck = {
  id: string;
  label: string;
  value: string;
  pass: boolean;
  note: string;
};

export type MapMeta = {
  resolution: Resolution;
  /** Server time the analysis finished, unix ms. */
  generatedAt?: number;
  /** Seconds the server caches this analysis before recomputing. */
  cacheSeconds?: number;
  /** Fraction of pool-bars with no trade, confirmed zero-volume plus missing (close carried forward). */
  staleShare?: number;
  /** Sum of every pool's raw bound midpoint: the divisor that puts shares and bounds on a 100% scale. */
  boundScale?: number;
  /** Fraction of pool-bars that traded. */
  tradedShare?: number;
  /** Fraction of pool-bars with a candle record whose volume is zero. */
  zeroVolumeShare?: number;
  /** Fraction of pool-bars with no candle record at all. */
  missingShare?: number;
  /** Circular-shift copies behind the correlation thresholds. */
  nullDraws?: number;
  /** Lowest and highest pairwise correlation threshold. */
  corrThresholdRange?: { min: number; max: number };
  /** Rows every AIC lag candidate was fitted on, and the candidates' AIC. */
  lagSelection?: { commonRows: number; candidates: Array<{ p: number; aic: number }> };
  /** Minimum |peak cross-correlation| for a lag to be reported. */
  corrThreshold?: number;
  stability?: SubsampleStability;
  checks?: ModelCheck[];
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
  /** Payload schema; the client rejects any other value. See schema.ts. */
  schemaVersion?: number;
  /** The share card for this exact result, and the signed query that makes /api/og draw it (see card.ts). */
  share?: { card: import("./card").ShareCard; query: string };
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
    /** Signed correlation at the reported lag. */
    peakCorr?: number[][];
    /** True where |peakCorr| is below the pair's threshold, so the lag is not reported. */
    weak?: boolean[][];
    /** True where the lag clears the threshold but the correlation is negative (opposite-direction moves). */
    inverse?: boolean[][];
    /** Per-pair threshold on |peakCorr|. */
    threshold?: number[][];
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
