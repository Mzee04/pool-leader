import "server-only";

import { getClient, type CoinGeckoClient } from "./cg";
import { discover } from "./econometrics";
import { whoMovedFirst } from "./events";
import { describeQuote, selectPools, type RawPool } from "./filters";
import { buildPanel } from "./panel";
import { cacheControlFor, samplingFor, windowSeconds } from "./sampling";
import { discoveryStatus } from "./status";
import { TtlCache } from "./ttl-cache";
import { curatedByMint, dexLabel, isSolanaMint, MIN_ACTIVE_FRAC, MIN_OBS } from "./tokens";
import type { MapResponse, PoolSummary, Resolution, TokenSummary, VenueResult, WindowId } from "./types";

const NEEDS_TWO =
  "Price discovery needs a race. This mint has fewer than two liquid Solana pools quoted in USD or SOL, each with at least $20k of liquidity and 24h volume. LST and other non-pegged quotes are left out.";

const INACTIVE =
  "Fewer than two pools traded on at least half the bars in this window, so a lead-lag estimate would be mostly forward-filled prices. Try 24H, or a mint that prints on more venues.";

const SHORT =
  "The overlapping sample is too short to estimate a vector error-correction model. Try a longer window.";

const UNSTABLE =
  "The information shares for this window are not a stable number. Try a longer window, where the pools actually trade against each other.";

const mapCache = new TtlCache<MapResponse>(24);
const mapInflight = new Map<string, Promise<MapResponse>>();

function toSummary(pool: RawPool): PoolSummary {
  return {
    dex: pool.dex,
    dexLabel: dexLabel(pool.dex),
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
  return { gated: true, reason, message, token, pools, omitted: [], venues: [], meta: undefined };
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
  const key = `${mint}:${windowId}:${sampling.source}:${sampling.timeframe}:${sampling.aggregate}`;
  const hit = mapCache.get(key, Date.now());
  if (hit) return hit;
  const pending = mapInflight.get(key);
  if (pending) return pending;

  const task = computeMap(mint, windowId, client)
    .then((value) => {
      const ttl = sampling.source === "coingecko" ? 15_000 : 60_000;
      mapCache.set(key, value, Date.now() + ttl);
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
  const pools = selected.pools.map(toSummary);
  const resolution = await client.resolve();
  const effective = samplingFor(resolution, windowId);

  if (selected.eligible < 2) {
    return gated(token, pools, effective, "needs_two_pools", NEEDS_TWO);
  }

  const span = windowSeconds(windowId);
  let candles = await Promise.all(
    selected.pools.map((pool) =>
      client.getOhlcv({
        pool: pool.address,
        mint,
        timeframe: effective.timeframe,
        aggregate: effective.aggregate,
        bars: effective.bars,
        windowSeconds: span,
      }),
    ),
  );
  const settled = await client.resolve();
  const used = samplingFor(settled, windowId);
  if (used.timeframe !== effective.timeframe || used.aggregate !== effective.aggregate) {
    candles = await Promise.all(
      selected.pools.map((pool) =>
        client.getOhlcv({
          pool: pool.address,
          mint,
          timeframe: used.timeframe,
          aggregate: used.aggregate,
          bars: used.bars,
          windowSeconds: span,
        }),
      ),
    );
  }

  const panel = buildPanel(
    candles.map((rows) => rows.map((candle) => ({ ts: candle.ts, close: candle.close, volume: candle.volume }))),
    used.barSeconds,
    MIN_ACTIVE_FRAC,
  );

  const keptPools = panel.keep.map((index) => selected.pools[index]!).filter(Boolean);
  const keptSummaries = keptPools.map(toSummary);
  const omitted = panel.dropped.flatMap((item) => {
    const pool = selected.pools[item.index];
    return pool ? [{ ...toSummary(pool), reason: item.reason }] : [];
  });
  if (keptPools.length < 2) {
    return { ...gated(token, pools, used, "inactive", INACTIVE), omitted };
  }

  const order = panel.keep
    .map((poolIndex, column) => ({ poolIndex, column, liquidity: selected.pools[poolIndex]!.liquidityUsd }))
    .sort((a, b) => b.liquidity - a.liquidity);
  const logP = panel.logP.map((row) => order.map((item) => row[item.column]!));
  const activity = order.map((item) => panel.activity[item.column]!);
  const orderedPools = order.map((item) => selected.pools[item.poolIndex]!);

  if (logP.length < MIN_OBS) {
    return { ...gated(token, keptSummaries, used, "short_sample", SHORT), omitted };
  }

  const discovery = discover(logP, used.barSeconds);
  if (!discovery.stable) {
    return { ...gated(token, keptSummaries, used, "unstable", UNSTABLE), omitted };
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

  const venues: VenueResult[] = orderedPools.map((pool, index) => ({
    dex: pool.dex,
    dexLabel: dexLabel(pool.dex),
    address: pool.address,
    name: pool.name,
    label: `${dexLabel(pool.dex)} · ${pool.name} · ${pool.address.slice(0, 4)}`,
    liquidityUsd: pool.liquidityUsd,
    volume24hUsd: pool.volume24hUsd,
    activity: activity[index] ?? 0,
    isLo: discovery.isLo[index] ?? 0,
    isHi: discovery.isHi[index] ?? 0,
    isMid: discovery.isMid[index] ?? 0,
    isMidRaw: discovery.isMidRaw[index] ?? 0,
    ggCs: discovery.ggCs[index] ?? 0,
    leadScore: discovery.score[index] ?? 0,
    meanAbsSpreadBps: meanAbs[index] ?? 0,
    rank: rankOf[index] ?? index + 1,
  }));

  const status = discoveryStatus(
    discovery.isLo,
    discovery.isHi,
    ranked.map((item) => item.index),
  );

  const labels = venues.map((venue) => venue.dexLabel);
  const lagSeconds = discovery.bestLag.map((row) => row.map((lag) => lag * used.barSeconds));

  const replay = whoMovedFirst(logP, 6, used.barSeconds <= 1 ? 8 : 4);
  const events = replay.map((event) => ({
    ts: panel.ts[event.returnIndex + 1] ?? panel.ts[panel.ts.length - 1]!,
    returnBps: event.returnBps,
    leaderIndex: event.leader,
    leaderLabel: venues[event.leader]?.label ?? "Unknown",
    lagBars: event.lagBars,
    lagSeconds: event.lagBars.map((lag) => (lag === null ? null : lag * used.barSeconds)),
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
      ? "One-minute bars still mix several venues inside the same candle, so the Cholesky bounds stay wide. A CoinGecko Analyst key unlocks 1-second candles, which is when those bounds collapse."
      : "One-second (or sub-minute) candles shrink the contemporaneous correlation, so the Hasbrouck lower and upper bounds sit closer together.";

  return {
    gated: false,
    token,
    pools,
    omitted,
    venues,
    status,
    pairwise: { labels, ll: discovery.ll, lagBars: discovery.bestLag, lagSeconds },
    series,
    events,
    meta: {
      resolution: used,
      window: windowId,
      nObs: logP.length,
      lags: discovery.lags,
      nPerms: discovery.nPerms,
      ggReliable: discovery.ggReliable,
      weakErrorCorrection: discovery.weakErrorCorrection,
      refAddress: orderedPools[0]!.address,
      boundWidth,
      caveat,
    },
  };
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
  const pools = selected.pools.map(toSummary);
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
