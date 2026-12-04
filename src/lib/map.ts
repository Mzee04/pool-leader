import "server-only";

import { CgHttpError, DeadlineError, FeedChangedError, getClient, type Candle, type CoinGeckoClient } from "./cg";
import { barShares, inversePairs, modelChecks, subsampleStability, thresholdRange, weakPairs } from "./diagnostics";
import { discover, minObsFor, type Identification } from "./econometrics";
import { whoMovedFirst } from "./events";
import { describeQuote, selectPools, type RawPool } from "./filters";
import { buildPanel } from "./panel";
import { cacheControlFor, samplingFor } from "./sampling";
import { discoveryStatus, normalizeBounds } from "./status";
import { poolDisplayNames } from "./pool-labels";
import { buildShareCard } from "./card";
import { cardQuery } from "./card-sign";
import { SCHEMA_VERSION } from "./schema";
import { TtlCache } from "./ttl-cache";
import { curatedByMint, dexLabel, isSolanaMint, MIN_ACTIVE_FRAC, MIN_OBS } from "./tokens";
import type {
  IdentificationSummary,
  MapResponse,
  PoolSummary,
  Resolution,
  TokenSummary,
  VenueResult,
  WindowCoverage,
  WindowId,
} from "./types";

const NEEDS_TWO =
  "Price discovery needs a race. This mint has fewer than two liquid Solana pools quoted in USD or SOL, each with at least $20k of liquidity and 24h volume. LST and other non-pegged quotes are left out.";

const INACTIVE =
  "Fewer than two pools traded on at least half the bars in this window, so a lead-lag estimate would be mostly forward-filled prices. This token may be too quiet right now: try another token, or check back later.";

const SHORT =
  "The overlapping sample is too short to estimate a vector error-correction model. Try a longer window.";

const UNSTABLE =
  "The information shares for this window are not a stable number. Try a longer window, where the pools actually trade against each other.";

const UNIDENTIFIED: Record<string, string> = {
  no_innovations:
    "At least one pool's price never moved in this window, so there is no price innovation to attribute. Any share would come from numerical regularization, not trades. No leader is named.",
  no_cointegration:
    "The pools' spreads do not mean-revert in this window (no law-of-one-price link was detected), so the common efficient price is not identified. No leader is named.",
  ill_conditioned:
    "The pools' price innovations are perfectly collinear in this window, so the model cannot tell them apart. No leader is named.",
  alpha_rank:
    "Error correction is too weak or degenerate in this window to pin down the common trend, so the information shares are not identified. No leader is named.",
  weak_error_correction:
    "Error correction is too weak in this window to normalise the common trend, so the information shares are not identified. No leader is named.",
  regularization:
    "The residual covariance could only be factored with heavy regularization, so the shares would reflect the fix-up rather than the data. No leader is named.",
};

/** Time budget for all upstream reads in one map, under Vercel's 60-second function limit. */
export const FETCH_BUDGET_MS = 52_000;
/** Whole-request guard. The route's maxDuration is 60 s. */
export const MAP_DEADLINE_MS = 57_000;

/**
 * One shared cutoff for every pool: the open time of the last fully closed bar
 * before `nowMs`, and the first bar of the requested window.
 */
export function analysisBounds(nowMs: number, barSeconds: number, bars: number): { startTs: number; endTs: number } {
  const nowSec = Math.floor(nowMs / 1000);
  const endTs = Math.floor(nowSec / barSeconds) * barSeconds - barSeconds;
  return { startTs: endTs - (bars - 1) * barSeconds, endTs };
}

function coverageOf(bounds: { startTs: number; endTs: number }, barSeconds: number, ts: number[]): WindowCoverage {
  const expectedBars = Math.floor((bounds.endTs - bounds.startTs) / barSeconds) + 1;
  const bars = ts.length;
  return {
    requestedStart: bounds.startTs,
    requestedEnd: bounds.endTs + barSeconds,
    actualStart: bars ? ts[0]! : bounds.startTs,
    actualEnd: bars ? ts[bars - 1]! + barSeconds : bounds.startTs,
    expectedBars,
    bars,
    fraction: expectedBars > 0 ? bars / expectedBars : 0,
  };
}

function summarize(identification: Identification): IdentificationSummary {
  return {
    identified: identification.identified,
    reason: identification.reason,
    alphaSingular: identification.alphaSingular,
    omegaConditionInverse: identification.omegaConditionInverse,
    trendScale: identification.trendScale,
    maxRelativeJitter: identification.maxRelativeJitter,
    spreadAdf: identification.spreadAdf ?? [],
  };
}

/** DEX label, extended with quote and address prefix wherever the same DEX appears more than once. */
export function uniqueLabels(
  pools: Array<{ dex: string; address: string; quoteSymbol: string }>,
  /** Every pool of the token, analysed or not: a pool that shares a DEX with an omitted one is labelled apart from it too. */
  universe: Array<{ dex: string }> = pools,
): string[] {
  const base = pools.map((pool) => dexLabel(pool.dex));
  const counts = new Map<string, number>();
  universe.forEach((pool) => counts.set(dexLabel(pool.dex), (counts.get(dexLabel(pool.dex)) ?? 0) + 1));
  const labels = pools.map((pool, index) => {
    const label = base[index]!;
    if ((counts.get(label) ?? 0) < 2) return label;
    return `${label} ${pool.quoteSymbol || "?"} · ${pool.address.slice(0, 4)}`;
  });
  // Address prefixes can still collide; widen until unique.
  const seen = new Map<string, number>();
  return labels.map((label, index) => {
    const hits = seen.get(label) ?? 0;
    seen.set(label, hits + 1);
    return hits === 0 ? label : `${label}${pools[index]!.address.slice(4, 8)}`;
  });
}

const mapCache = new TtlCache<MapResponse>(24);

/** Server-side reuse of one finished analysis. Keeps repeat visits and refreshes off the CoinGecko quota. */
export function mapTtlMs(source: Resolution["source"]): number {
  return source === "coingecko" ? 30_000 : 60_000;
}
const mapInflight = new Map<string, Promise<MapResponse>>();

function displayNamesFor(pools: RawPool[]): Map<string, string> {
  return poolDisplayNames(pools.map((pool) => ({ address: pool.address, dexLabel: dexLabel(pool.dex), name: pool.name })));
}

function toSummary(pool: RawPool, names?: Map<string, string>): PoolSummary {
  return {
    dex: pool.dex,
    dexLabel: dexLabel(pool.dex),
    displayName: names?.get(pool.address),
    address: pool.address,
    name: pool.name,
    baseMint: pool.baseMint,
    quoteMint: pool.quoteMint,
    quoteSymbol: describeQuote(pool),
    liquidityUsd: pool.liquidityUsd,
    volume24hUsd: pool.volume24hUsd,
  };
}

async function resolveToken(client: CoinGeckoClient, mint: string): Promise<TokenSummary> {
  const curated = curatedByMint(mint);
  if (curated) return curated;
  const meta = await client.getToken(mint);
  if (!meta) {
    return { mint, symbol: mint.slice(0, 4).toUpperCase(), name: "Unknown mint", curated: false };
  }
  return { mint: meta.mint || mint, symbol: meta.symbol, name: meta.name, curated: false };
}

function gated(
  token: TokenSummary,
  pools: PoolSummary[],
  resolution: Resolution,
  reason: NonNullable<MapResponse["reason"]>,
  message: string,
): MapResponse {
  return { schemaVersion: SCHEMA_VERSION, gated: true, reason, message, token, pools, omitted: [], venues: [], meta: undefined };
}

function downsample(count: number, maxPoints: number): number[] {
  if (count <= maxPoints) return Array.from({ length: count }, (_, i) => i);
  const indexes: number[] = [];
  const step = (count - 1) / (maxPoints - 1);
  let last = -1;
  for (let i = 0; i < maxPoints; i++) {
    const index = Math.round(i * step);
    if (index !== last) indexes.push(index);
    last = index;
  }
  return indexes;
}

function withDeadline<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const guard = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new DeadlineError()), ms);
  });
  return Promise.race([work, guard]).finally(() => clearTimeout(timer));
}

export async function buildMap(
  mint: string,
  windowId: WindowId,
  client: CoinGeckoClient = getClient(),
): Promise<MapResponse> {
  if (!isSolanaMint(mint)) {
    throw new Error("Token must be a Solana mint address.");
  }
  const baseResolution = await client.resolve();
  const sampling = samplingFor(baseResolution, windowId);
  const key = `v${SCHEMA_VERSION}:${mint}:${windowId}:${sampling.source}:${sampling.timeframe}:${sampling.aggregate}`;
  const hit = mapCache.get(key, Date.now());
  if (hit) return hit;
  const pending = mapInflight.get(key);
  if (pending) return pending;

  const task = withDeadline(computeMap(mint, windowId, client), MAP_DEADLINE_MS)
    .then((value) => {
      mapCache.set(key, value, Date.now() + mapTtlMs(value.meta?.resolution.source ?? sampling.source));
      return value;
    })
    .finally(() => {
      mapInflight.delete(key);
    });
  mapInflight.set(key, task);
  return task;
}

async function computeMap(
  mint: string,
  windowId: WindowId,
  client: CoinGeckoClient,
): Promise<MapResponse> {
  const token = await resolveToken(client, mint);
  const raw = await client.getPools(mint);
  const selected = selectPools(raw, mint);
  const names = displayNamesFor(selected.pools);
  const pools = selected.pools.map((pool) => toSummary(pool, names));
  const resolution = await client.resolve();
  const effective = samplingFor(resolution, windowId);

  if (selected.eligible < 2) {
    return gated(token, pools, effective, "needs_two_pools", NEEDS_TWO);
  }

  const deadlineAt = client.clock() + FETCH_BUDGET_MS;
  let used = effective;
  let bounds = analysisBounds(client.clock(), used.barSeconds, used.bars);
  let candles: Candle[][] = [];
  // One source and one resolution per job. If the paid feed fails on any page
  // the whole panel is re-read from the public feed, never stitched together.
  for (let attempt = 0; ; attempt++) {
    const settled = await Promise.allSettled(
      selected.pools.map((pool) =>
        client.getOhlcv({
          pool: pool.address,
          mint,
          source: used.source,
          timeframe: used.timeframe,
          aggregate: used.aggregate,
          startTs: bounds.startTs,
          endTs: bounds.endTs,
          deadlineAt,
        }),
      ),
    );
    const failures = settled.flatMap((item) => (item.status === "rejected" ? [item.reason as unknown] : []));
    if (!failures.length) {
      candles = settled.map((item) => (item.status === "fulfilled" ? item.value : []));
      break;
    }
    const changed = failures.some((error) => error instanceof FeedChangedError);
    const hard = failures.find((error) => !(error instanceof FeedChangedError));
    if (hard) throw hard;
    if (!changed || attempt >= 1) throw new CgHttpError("The data feed changed twice during one analysis. Try again.", 503);
    const fallback = samplingFor(await client.resolve(), windowId);
    if (fallback.source === used.source) throw new CgHttpError("The data feed changed during the analysis. Try again.", 503);
    used = fallback;
    bounds = analysisBounds(client.clock(), used.barSeconds, used.bars);
  }

  const panel = buildPanel(
    candles.map((rows) => rows.map((candle) => ({ ts: candle.ts, close: candle.close, volume: candle.volume }))),
    used.barSeconds,
    MIN_ACTIVE_FRAC,
    bounds,
  );
  const coverage = coverageOf(bounds, used.barSeconds, panel.ts);

  const keptPools = panel.keep.map((index) => selected.pools[index]!).filter(Boolean);
  const keptSummaries = keptPools.map((pool) => toSummary(pool, names));
  const omitted = panel.dropped.flatMap((item) => {
    const pool = selected.pools[item.index];
    return pool ? [{ ...toSummary(pool, names), reason: item.reason }] : [];
  });
  if (keptPools.length < 2) {
    return { ...gated(token, pools, used, "inactive", INACTIVE), omitted, coverage };
  }

  const order = panel.keep
    .map((poolIndex, column) => ({ poolIndex, column, liquidity: selected.pools[poolIndex]!.liquidityUsd }))
    .sort((a, b) => b.liquidity - a.liquidity);
  const logP = panel.logP.map((row) => order.map((item) => row[item.column]!));
  const activity = order.map((item) => panel.activity[item.column]!);
  const traded = panel.traded.map((row) => order.map((item) => row[item.column] ?? false));
  const observed = panel.observed.map((row) => order.map((item) => row[item.column] ?? false));
  const orderedPools = order.map((item) => selected.pools[item.poolIndex]!);

  if (logP.length < Math.max(MIN_OBS, minObsFor(orderedPools.length))) {
    return { ...gated(token, keptSummaries, used, "short_sample", SHORT), omitted, coverage };
  }

  const discovery = discover(logP, used.barSeconds);
  const identification = summarize(discovery.identification);
  if (discovery.identification.reason === "short_sample") {
    return { ...gated(token, keptSummaries, used, "short_sample", SHORT), omitted, coverage, identification };
  }
  if (!discovery.identification.identified) {
    const message = UNIDENTIFIED[discovery.identification.reason ?? ""] ?? UNIDENTIFIED.alpha_rank!;
    return { ...gated(token, keptSummaries, used, "unidentified", message), omitted, coverage, identification };
  }
  if (!discovery.stable) {
    return { ...gated(token, keptSummaries, used, "unstable", UNSTABLE), omitted, coverage, identification };
  }
  const n = orderedPools.length;
  const spreads = Array.from({ length: n }, () => new Array<number>(logP.length).fill(0));
  for (let t = 0; t < logP.length; t++) {
    for (let j = 0; j < n; j++) spreads[j]![t] = (logP[t]![j]! - logP[t]![0]!) * 1e4;
  }
  const meanAbs = spreads.map((row, j) => {
    if (j === 0) return 0;
    const total = row.reduce((sum, value) => sum + Math.abs(value), 0);
    return total / row.length;
  });

  const ranked = orderedPools.map((pool, index) => ({ index, mid: discovery.isMid[index] ?? 0 }));
  ranked.sort((a, b) => b.mid - a.mid || a.index - b.index);
  const rankOf = new Array<number>(n);
  ranked.forEach((item, rank) => {
    rankOf[item.index] = rank + 1;
  });

  const shortLabels = uniqueLabels(
    orderedPools.map((pool) => ({ ...pool, quoteSymbol: describeQuote(pool) })),
    selected.pools,
  );
  const shareBounds = normalizeBounds(discovery.isLo, discovery.isHi);
  const venues: VenueResult[] = orderedPools.map((pool, index) => ({
    dex: pool.dex,
    dexLabel: dexLabel(pool.dex),
    displayName: names.get(pool.address),
    address: pool.address,
    name: pool.name,
    label: `${dexLabel(pool.dex)} · ${pool.name} · ${pool.address.slice(0, 4)}`,
    shortLabel: shortLabels[index]!,
    liquidityUsd: pool.liquidityUsd,
    volume24hUsd: pool.volume24hUsd,
    activity: activity[index] ?? 0,
    isLo: shareBounds.lo[index] ?? 0,
    isHi: shareBounds.hi[index] ?? 0,
    isMid: discovery.isMid[index] ?? 0,
    isMidRaw: discovery.isMidRaw[index] ?? 0,
    isLoRaw: discovery.isLo[index] ?? 0,
    isHiRaw: discovery.isHi[index] ?? 0,
    ggCs: discovery.ggCs[index] ?? 0,
    leadScore: discovery.score[index] ?? 0,
    meanAbsSpreadBps: meanAbs[index] ?? 0,
    rank: rankOf[index] ?? index + 1,
    quoteSymbol: describeQuote(pool),
  }));

  const status = discoveryStatus(
    discovery.isLo,
    discovery.isHi,
    ranked.map((item) => item.index),
  );

  const labels = venues.map((venue) => venue.shortLabel);
  const lagSeconds = discovery.bestLag.map((row) => row.map((lag) => lag * used.barSeconds));

  const replay = whoMovedFirst(logP, 6, used.barSeconds <= 1 ? 8 : 4, traded, observed);
  const events = replay.map((event) => ({
    ts: panel.ts[event.returnIndex + 1] ?? panel.ts[panel.ts.length - 1]!,
    returnBps: event.returnBps,
    leaderIndex: event.leader,
    leaderIndexes: event.leaders,
    simultaneous: event.simultaneous,
    leaderLabel: event.simultaneous
      ? `Simultaneous: ${event.leaders.map((index) => venues[index]?.shortLabel ?? "?").join(", ")}`
      : venues[event.leader]?.label ?? "Unknown",
    lagBars: event.lagBars,
    lagSeconds: event.lagBars.map((lag) => (lag === null ? null : lag * used.barSeconds)),
    thresholdBps: event.thresholdBps,
    direction: event.direction,
    windowTs: panel.ts.slice(event.fromPrice, event.toPrice + 1),
    path: event.path,
    states: event.states,
  }));

  const displayIndex = downsample(logP.length, 720);
  const series = {
    ts: displayIndex.map((index) => panel.ts[index]!),
    prices: venues.map((_, venue) => displayIndex.map((index) => Math.exp(logP[index]![venue]!))),
    spreadsBps: venues.map((_, venue) => displayIndex.map((index) => spreads[venue]![index]!)),
  };

  const boundWidth =
    venues.reduce((sum, venue) => sum + Math.max(0, venue.isHi - venue.isLo), 0) / venues.length;

  const caveat =
    used.barSeconds >= 60
      ? "One-minute bars mix several venues inside the same candle, so the ordering bounds tend to stay wide. Our working hypothesis is that 1-second candles (CoinGecko Analyst key) narrow them; that is not guaranteed for every token or window."
      : "Sub-minute candles usually reduce contemporaneous correlation, which can narrow the ordering bounds. Whether they actually narrowed here is shown by the bound width below.";

  const weak = weakPairs(discovery.peakCorr, discovery.nullThreshold);
  const range = thresholdRange(discovery.nullThreshold);
  const shares = barShares(traded, observed);
  const stability = subsampleStability(logP, used.barSeconds, 3, panel.ts);
  const checks = modelChecks({
    identification,
    ggReliable: discovery.ggReliable,
    weakErrorCorrection: discovery.weakErrorCorrection,
    nObs: logP.length,
    lags: discovery.lags,
    nPools: n,
    stability,
  });

  const response: MapResponse = {
    schemaVersion: SCHEMA_VERSION,
    gated: false,
    token,
    pools,
    omitted,
    venues,
    status,
    pairwise: {
      labels,
      ll: discovery.ll,
      lagBars: discovery.bestLag,
      lagSeconds,
      peakCorr: discovery.peakCorr,
      weak,
      inverse: inversePairs(discovery.peakCorr, weak),
      threshold: discovery.nullThreshold,
    },
    series,
    events,
    meta: {
      resolution: used,
      generatedAt: client.clock(),
      cacheSeconds: mapTtlMs(used.source) / 1000,
      staleShare: shares.zeroVolume + shares.missing,
      boundScale: shareBounds.scale,
      tradedShare: shares.traded,
      zeroVolumeShare: shares.zeroVolume,
      missingShare: shares.missing,
      nullDraws: discovery.nullDraws,
      corrThreshold: range ? (range.min + range.max) / 2 : undefined,
      corrThresholdRange: range ?? undefined,
      lagSelection: discovery.lagSelection,
      stability,
      checks,
      window: windowId,
      nObs: logP.length,
      lags: discovery.lags,
      nPerms: discovery.nPerms,
      ggReliable: discovery.ggReliable,
      weakErrorCorrection: discovery.weakErrorCorrection,
      refAddress: orderedPools[0]!.address,
      boundWidth,
      caveat,
      coverage,
      identification,
    },
  };
  const card = buildShareCard(response, token.symbol);
  response.share = { card, query: cardQuery(card) };
  return response;
}

export async function listPools(mint: string, client: CoinGeckoClient = getClient()): Promise<{
  token: TokenSummary;
  pools: PoolSummary[];
  gated: boolean;
  message: string | null;
  resolution: Resolution;
}> {
  if (!isSolanaMint(mint)) throw new Error("Token must be a Solana mint address.");
  const token = await resolveToken(client, mint);
  const selected = selectPools(await client.getPools(mint), mint);
  const listNames = displayNamesFor(selected.pools);
  const pools = selected.pools.map((pool) => toSummary(pool, listNames));
  const resolution = await client.resolve();
  const gatedResponse = selected.eligible < 2;
  return {
    token,
    pools,
    gated: gatedResponse,
    message: gatedResponse ? NEEDS_TWO : null,
    resolution,
  };
}

export { cacheControlFor };
