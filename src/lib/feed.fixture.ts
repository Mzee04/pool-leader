/**
 * In-memory stand-in for the CoinGecko onchain / GeckoTerminal OHLCV API, used
 * by tests. `before_timestamp` is inclusive, responses are newest-first, and
 * by default every page returns 1,000 bars regardless of `limit`, which is the
 * worst case for over-fetching.
 */
export type FakePool = {
  address: string;
  dex?: string;
  name?: string;
  quoteMint?: string;
  liquidityUsd?: number;
  /** First bar this pool has (unix seconds). */
  firstTs?: number;
  price: (ts: number) => number;
  volume?: (ts: number) => number;
};

export type FakeFeedOptions = {
  mint: string;
  pools: FakePool[];
  nowSec: () => number;
  honourLimit?: boolean;
  /** Return a Response to override a request (status codes, failures). */
  intercept?: (url: URL, call: number) => Response | null;
};

export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const SOL_MINT_FIXTURE = "So11111111111111111111111111111111111111112";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

export function fakeFeed(options: FakeFeedOptions) {
  const calls: string[] = [];
  const fetchImpl: typeof fetch = async (input) => {
    const url = new URL(String(input));
    calls.push(url.toString());
    const override = options.intercept?.(url, calls.length);
    if (override) return override;

    const poolsMatch = url.pathname.match(/\/tokens\/([^/]+)\/pools$/);
    if (poolsMatch) {
      if (url.searchParams.get("page") !== "1") return json({ data: [] });
      const mint = poolsMatch[1]!;
      const list = mint === options.mint ? options.pools : [{ address: "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE", name: "SOL / USDC", price: () => 1 }];
      return json({
        data: list.map((pool) => ({
          id: `solana_${pool.address}`,
          attributes: {
            address: pool.address,
            name: pool.name ?? "TOKEN / USDC",
            reserve_in_usd: String(pool.liquidityUsd ?? 500_000),
            volume_usd: { h24: "900000" },
          },
          relationships: {
            base_token: { data: { id: `solana_${mint}` } },
            quote_token: { data: { id: `solana_${pool.quoteMint ?? USDC_MINT}` } },
            dex: { data: { id: pool.dex ?? "orca" } },
          },
        })),
      });
    }

    const ohlcv = url.pathname.match(/\/pools\/([^/]+)\/ohlcv\/(second|minute)$/);
    if (ohlcv) {
      const pool = options.pools.find((item) => item.address === ohlcv[1]) ?? {
        address: ohlcv[1]!,
        price: () => 100,
      };
      const aggregate = Number(url.searchParams.get("aggregate") ?? "1");
      const bar = ohlcv[2] === "second" ? aggregate : 60 * aggregate;
      const limit = Number(url.searchParams.get("limit") ?? "100");
      const count = options.honourLimit ? Math.min(1000, limit) : 1000;
      const nowSec = options.nowSec();
      const current = Math.floor(nowSec / bar) * bar;
      const beforeRaw = url.searchParams.get("before_timestamp");
      let top = beforeRaw === null ? current : Math.floor(Number(beforeRaw) / bar) * bar;
      if (top > current) top = current;
      const rows: number[][] = [];
      for (let i = 0; i < count; i++) {
        const ts = top - i * bar;
        if (pool.firstTs !== undefined && ts < pool.firstTs) break;
        const close = pool.price(ts);
        rows.push([ts, close, close, close, close, pool.volume ? pool.volume(ts) : 10]);
      }
      return json({ data: { attributes: { ohlcv_list: rows } } });
    }

    if (url.pathname.match(/\/tokens\/[^/]+$/)) return json({ data: { attributes: { symbol: "TKN", name: "Token" } } });
    return json({ error: "not found" }, 404);
  };
  return { fetchImpl, calls };
}
