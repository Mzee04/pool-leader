import "server-only";

import { CgHttpError, FeedChangedError, getClient, type Candle, type CoinGeckoClient } from "./cg";
import { discover, minObsFor } from "./econometrics";
import { describeQuote, selectPools, type RawPool } from "./filters";
import { buildPanel } from "./panel";
import { discoveryStatus, normalizeBounds } from "./status";
import { poolDisplayNames } from "./pool-labels";
import { SCHEMA_VERSION } from "./schema";
import { TtlCache } from "./ttl-cache";
import { curatedByMint, dexLabel, isSolanaMint, MIN_ACTIVE_FRAC, MIN_OBS } from "./tokens";
import { uniqueLabels } from "./map";
import type { TokenSummary } from "./types";
import type { ChallengeLevel, ChallengeResponse } from "./challenge-types";

export type { ChallengeLevel, ChallengeResponse, ChallengeVenue } from "./challenge-types";

export type ChallengeWindow = "1h";

export const CHALLENGE_WINDOWS: Record<ChallengeWindow, number> = { "1h": 3600 };
/** Bar sizes compared, all built from the same 1-second candles. */
export const CHALLENGE_BARS = [1, 15, 60] as const;
/** Finished challenges are reused this long: each run reads about four Analyst pages per pool. */
export const CHALLENGE_TTL_MS = 10 * 60_000;

/** Bucket ascending candles into `barSeconds` bars aligned to the epoch: last close, summed volume. */
export function aggregateCandles(candles: Candle[], barSeconds: number): Candle[] {
  if (barSeconds <= 1) return candles.slice();
  const out: Candle[] = [];
  let current: Candle | null = null;
  for (const candle of candles) {
    const bucket = Math.floor(candle.ts / barSeconds) * barSeconds;
    if (!current || current.ts !== bucket) {
      if (current) out.push(current);
      current = { ...candle, ts: bucket };
      continue;
    }
    current.high = Math.max(current.high, candle.high);
    current.low = Math.min(current.low, candle.low);
    current.close = candle.close;
    current.volume += candle.volume;
  }
  if (current) out.push(current);
  return out;
}

/** Last `seconds` ending at the close of the last fully finished minute, so every bar size tiles it exactly. */
export function challengeBounds(nowMs: number, seconds: number): { startTs: number; endTs: number } {
  const lastMinuteOpen = Math.floor(nowMs / 1000 / 60) * 60 - 60;
  const endTs = lastMinuteOpen + 59;
  return { startTs: endTs + 1 - seconds, endTs };
}

function label(barSeconds: number): string {
  return barSeconds >= 60 ? `${barSeconds / 60}m` : `${barSeconds}s`;
}

/** Fit one resolution on a fixed, liquidity-ordered set of pool columns. */
export function analyseLevel(
  series: Candle[][],
  barSeconds: number,
  bounds: { startTs: number; endTs: number },
  pools: Array<{ address: string; shortLabel: string }>,
): ChallengeLevel {
  const base = { barSeconds, label: label(barSeconds) };
  const panel = buildPanel(
    series.map((rows) => rows.map((row) => ({ ts: row.ts, close: row.close, volume: row.volume }))),
    barSeconds,
    0,
    { startTs: bounds.startTs, endTs: bounds.endTs + 1 - barSeconds },
  );
  if (panel.keep.length !== pools.length) {
    return { ...base, nObs: panel.ts.length, ok: false, reason: "A pool had no usable opening price at this bar size, so the pool set would differ." };
  }
  const logP = panel.logP;
  if (logP.length < Math.max(MIN_OBS, minObsFor(pools.length))) {
    return { ...base, nObs: logP.length, ok: false, reason: `Only ${logP.length} bars, too few to estimate the model.` };
  }
  const discovery = discover(logP, barSeconds, { nullDraws: 0 });
  if (!discovery.identification.identified) {
    return {
      ...base,
      nObs: logP.length,
      ok: false,
      reason: `Not identified (${discovery.identification.reason ?? "unknown"}). No shares are reported.`,
    };
  }
  if (!discovery.stable) {
    return { ...base, nObs: logP.length, ok: false, reason: "Shares were not numerically stable." };
  }
  const order = pools.map((_, index) => index).sort((a, b) => (discovery.isMid[b] ?? 0) - (discovery.isMid[a] ?? 0) || a - b);
  const rank = new Array<number>(pools.length);
  order.forEach((index, position) => {
    rank[index] = position + 1;
  });
  const shareBounds = normalizeBounds(discovery.isLo, discovery.isHi);
  const venues = pools.map((pool, index) => ({
    address: pool.address,
    shortLabel: pool.shortLabel,
    isMid: discovery.isMid[index] ?? 0,
    isLo: shareBounds.lo[index] ?? 0,
    isHi: shareBounds.hi[index] ?? 0,
    rank: rank[index]!,
  }));
  const boundWidth = venues.reduce((sum, venue) => sum + Math.max(0, venue.isHi - venue.isLo), 0) / venues.length;
  return {
    ...base,
    nObs: logP.length,
    ok: true,
    lags: discovery.lags,
    nPerms: discovery.nPerms,
    status: discoveryStatus(discovery.isLo, discovery.isHi, order),
    boundWidth,
    venues,
  };
}

export function compareLevels(fine: ChallengeLevel, coarse: ChallengeLevel): Extract<ChallengeResponse, { available: true }>["comparison"] {
  if (!fine.ok || !coarse.ok || !fine.venues || !coarse.venues) {
    return { boundWidthChangePp: null, leaderChanged: null, rankChanges: [] };
  }
  const coarseByAddress = new Map(coarse.venues.map((venue) => [venue.address, venue]));
  const fineTop = fine.venues.find((venue) => venue.rank === 1)?.address;
  const coarseTop = coarse.venues.find((venue) => venue.rank === 1)?.address;
  return {
    boundWidthChangePp: ((coarse.boundWidth ?? 0) - (fine.boundWidth ?? 0)) * 100,
    leaderChanged: fineTop !== coarseTop,
    rankChanges: fine.venues
      .map((venue) => ({
        address: venue.address,
        shortLabel: venue.shortLabel,
        fine: venue.rank,
        coarse: coarseByAddress.get(venue.address)?.rank ?? 0,
      }))
      .filter((item) => item.fine !== item.coarse),
  };
}

const cache = new TtlCache<ChallengeResponse>(16);
const inflight = new Map<string, Promise<ChallengeResponse>>();

/** A finished, still-fresh run, if any. Lets the route skip rate limiting for cached reads. */
export function cachedChallenge(mint: string, windowId: ChallengeWindow): ChallengeResponse | undefined {
  return cache.get(`v${SCHEMA_VERSION}:${mint}:${windowId}`, Date.now());
}

/** A fresh run is not allowed to recompute a result younger than this: nothing new could have finished. */
export const FRESH_MIN_AGE_MS = 60_000;

export async function runChallenge(
  mint: string,
  windowId: ChallengeWindow,
  client: CoinGeckoClient = getClient(),
  options: { fresh?: boolean } = {},
): Promise<ChallengeResponse> {
  if (!isSolanaMint(mint)) throw new Error("Token must be a Solana mint address.");
  const key = `v${SCHEMA_VERSION}:${mint}:${windowId}`;
  const hit = cache.get(key, Date.now());
  if (hit && (!options.fresh || (hit.available && Date.now() - hit.generatedAt < FRESH_MIN_AGE_MS))) return hit;
  const pending = inflight.get(key);
  if (pending) return pending;
  const task = computeChallenge(mint, windowId, client)
    .then((value) => {
      if (value.available) cache.set(key, value, Date.now() + CHALLENGE_TTL_MS);
      return value;
    })
    .finally(() => inflight.delete(key));
  inflight.set(key, task);
  return task;
}

export async function computeChallenge(mint: string, windowId: ChallengeWindow, client: CoinGeckoClient): Promise<ChallengeResponse> {
  const resolution = await client.resolve();
  if (!client.hasKey() || resolution.source !== "coingecko") {
    return {
      available: false,
      message: "The Resolution Challenge needs the CoinGecko Analyst feed for 1-second candles, and it is not active right now. The rest of the map still runs on the public minute feed.",
    };
  }
  const curated = curatedByMint(mint);
  const meta = curated ? null : await client.getToken(mint);
  const token: TokenSummary = curated ?? {
    mint,
    symbol: meta?.symbol ?? mint.slice(0, 4).toUpperCase(),
    name: meta?.name ?? "Unknown mint",
    curated: false,
  };
  const selected = selectPools(await client.getPools(mint), mint);
  if (selected.eligible < 2) {
    return { available: false, message: "This mint has fewer than two eligible pools, so there is no race to compare." };
  }
  const bounds = challengeBounds(client.clock(), CHALLENGE_WINDOWS[windowId]);
  const deadlineAt = client.clock() + 45_000;
  let raw: Candle[][];
  try {
    raw = await Promise.all(
      selected.pools.map((pool) =>
        client.getOhlcv({
          pool: pool.address,
          mint,
          source: "coingecko",
          timeframe: "second",
          aggregate: 1,
          startTs: bounds.startTs,
          endTs: bounds.endTs,
          deadlineAt,
        }),
      ),
    );
  } catch (error) {
    if (error instanceof FeedChangedError) {
      return { available: false, message: "The Analyst feed refused or throttled a request mid-run, so no comparison was made. Try again in a few minutes." };
    }
    throw error;
  }

  // Pool set is fixed by the strictest resolution: the 1-second activity rule used by the map.
  const fine = buildPanel(
    raw.map((rows) => rows.map((row) => ({ ts: row.ts, close: row.close, volume: row.volume }))),
    1,
    MIN_ACTIVE_FRAC,
    bounds,
  );
  const keptIndexes = fine.keep.slice().sort((a, b) => selected.pools[b]!.liquidityUsd - selected.pools[a]!.liquidityUsd);
  const keptPools: RawPool[] = keptIndexes.map((index) => selected.pools[index]!);
  const names = poolDisplayNames(
    selected.pools.map((pool) => ({ address: pool.address, dexLabel: dexLabel(pool.dex), name: pool.name })),
  );
  const labels = uniqueLabels(
    keptPools.map((pool) => ({ ...pool, quoteSymbol: describeQuote(pool) })),
    selected.pools,
  );
  const pools = keptPools.map((pool, index) => ({
    address: pool.address,
    shortLabel: labels[index]!,
    displayName: names.get(pool.address),
    name: pool.name,
    dexLabel: dexLabel(pool.dex),
    quoteSymbol: describeQuote(pool),
    liquidityUsd: pool.liquidityUsd,
  }));
  const omitted = fine.dropped.flatMap((item) => {
    const pool = selected.pools[item.index];
    return pool ? [{ address: pool.address, name: names.get(pool.address) ?? `${dexLabel(pool.dex)} · ${pool.name}`, reason: item.reason }] : [];
  });
  if (keptPools.length < 2) {
    return {
      available: false,
      message: "Fewer than two pools traded on at least half of the 1-second bars in this window, so there is no like-for-like race to compare. Try another token or come back later.",
    };
  }
  const series = keptIndexes.map((index) => raw[index]!);
  const levels = CHALLENGE_BARS.map((bar) =>
    analyseLevel(
      series.map((rows) => aggregateCandles(rows, bar)),
      bar,
      bounds,
      pools,
    ),
  );
  return {
    available: true,
    schemaVersion: SCHEMA_VERSION,
    token,
    window: windowId,
    startTs: bounds.startTs,
    endTs: bounds.endTs + 1,
    pools,
    omitted,
    levels,
    comparison: compareLevels(levels[0]!, levels[levels.length - 1]!),
    generatedAt: client.clock(),
    cacheSeconds: CHALLENGE_TTL_MS / 1000,
  };
}

export { CgHttpError };
