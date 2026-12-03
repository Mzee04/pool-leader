import { describe, expect, it } from "vitest";

import { CgHttpError, CoinGeckoClient, parseOhlcv, parsePools } from "./cg";

const SOL = "So11111111111111111111111111111111111111112";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

function jsonResponse(body: unknown, status = 200, headers?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

function poolBody(address: string, name: string) {
  return {
    data: [
      {
        id: `solana_${address}`,
        attributes: {
          address,
          name,
          reserve_in_usd: "250000",
          volume_usd: { h24: "80000" },
        },
        relationships: {
          base_token: { data: { id: `solana_${SOL}` } },
          quote_token: { data: { id: `solana_${USDC}` } },
          dex: { data: { id: "orca" } },
        },
      },
    ],
  };
}

function ohlcvBody() {
  return { data: { attributes: { ohlcv_list: [[1_700_000_000, 1, 2, 0.5, 1.5, 10]] } } };
}

describe("response parsers", () => {
  it("reads pool relationships and newest-first candles", () => {
    const pools = parsePools(poolBody("PoolAddr1111111111111111111111111111111111", "SOL / USDC"));
    expect(pools[0]).toMatchObject({
      dex: "orca",
      baseMint: SOL,
      quoteMint: USDC,
      liquidityUsd: 250000,
      volume24hUsd: 80000,
    });
    expect(parseOhlcv(ohlcvBody())[0]).toMatchObject({ ts: 1_700_000_000, close: 1.5, volume: 10 });
  });
});

describe("CoinGecko client", () => {
  it("uses GeckoTerminal minute candles when no key is configured", async () => {
    const seen: Array<{ url: string; headers: Headers }> = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      seen.push({ url: String(input), headers: new Headers(init?.headers) });
      if (String(input).includes("/pools?")) return jsonResponse(poolBody("Abcdefghijkmnopqrstuvwxyz123456789", "SOL / USDC"));
      return jsonResponse(ohlcvBody());
    };
    const client = new CoinGeckoClient({
      fetchImpl,
      env: {},
      publicGapMs: 0,
      proGapMs: 0,
      sleep: async () => undefined,
      backoffMs: [0],
    });
    const resolution = await client.resolve();
    expect(resolution).toMatchObject({ source: "geckoterminal", timeframe: "minute", label: "1m (Public Fallback)" });
    const candles = await client.getOhlcv({
      pool: "Abcdefghijkmnopqrstuvwxyz123456789",
      mint: SOL,
      timeframe: "second",
      aggregate: 1,
      bars: 10,
    });
    expect(candles).toHaveLength(1);
    expect(seen.every((call) => call.url.startsWith("https://api.geckoterminal.com/api/v2/"))).toBe(true);
    expect(seen.every((call) => !call.headers.has("x-cg-pro-api-key"))).toBe(true);
    expect(seen.some((call) => call.url.includes("/ohlcv/minute"))).toBe(true);
    expect(seen[0]?.headers.get("accept")).toBe("application/json;version=20230302");
  });

  it("sends the pro key server-side and keeps 1-second candles when the probe succeeds", async () => {
    const seen: string[] = [];
    const headersSeen: string[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      seen.push(url);
      headersSeen.push(new Headers(init?.headers).get("x-cg-pro-api-key") ?? "");
      if (url.includes("/pools?")) return jsonResponse(poolBody("PoolSecond11111111111111111111111111111", "SOL / USDC"));
      return jsonResponse(ohlcvBody());
    };
    const client = new CoinGeckoClient({
      fetchImpl,
      env: { COINGECKO_API_KEY: "analyst-key-not-for-the-client" },
      publicGapMs: 0,
      proGapMs: 0,
      sleep: async () => undefined,
      backoffMs: [0],
    });
    const resolution = await client.resolve();
    expect(resolution.label).toBe("1s (CoinGecko Analyst)");
    expect(seen[0]).toContain("https://pro-api.coingecko.com/api/v3/onchain/");
    expect(seen.some((url) => url.includes("/ohlcv/second"))).toBe(true);
    expect(headersSeen.every((value) => value === "analyst-key-not-for-the-client")).toBe(true);
    expect(JSON.stringify(resolution)).not.toContain("analyst-key");
  });

  it("falls back to the public minute feed when the second probe is forbidden", async () => {
    const seen: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      seen.push(url);
      if (url.includes("pro-api") && url.includes("/ohlcv/second")) {
        return jsonResponse({ error: "timeframe=second is exclusive to Paid plan subscribers" }, 401);
      }
      if (url.includes("/pools?")) return jsonResponse(poolBody("PoolPublic11111111111111111111111111111", "SOL / USDC"));
      return jsonResponse(ohlcvBody());
    };
    const client = new CoinGeckoClient({
      fetchImpl,
      env: { COINGECKO_API_KEY: "limited-key" },
      publicGapMs: 0,
      proGapMs: 0,
      sleep: async () => undefined,
      backoffMs: [0],
    });
    const resolution = await client.resolve();
    expect(resolution).toMatchObject({ source: "geckoterminal", timeframe: "minute" });
    await client.getPools(SOL);
    const poolCalls = seen.filter((url) => url.includes("/tokens/") && url.includes("/pools?"));
    expect(poolCalls.some((url) => url.startsWith("https://api.geckoterminal.com/"))).toBe(true);
  });

  it("retries a 429 and then serves the cached body", async () => {
    let calls = 0;
    const fetchImpl: typeof fetch = async () => {
      calls += 1;
      if (calls === 1) return jsonResponse({ error: "slow down" }, 429, { "retry-after": "0" });
      return jsonResponse(poolBody("PoolCached11111111111111111111111111111", "SOL / USDC"));
    };
    const client = new CoinGeckoClient({
      fetchImpl,
      env: {},
      publicGapMs: 0,
      proGapMs: 0,
      sleep: async () => undefined,
      backoffMs: [0, 0],
      poolTtlMs: 60_000,
    });
    const first = await client.getPools(SOL);
    const second = await client.getPools(SOL);
    expect(first).toHaveLength(1);
    expect(second).toEqual(first);
    expect(calls).toBe(2);
  });

  it("asks for one minute bar per minute of window after a second-feed refusal", async () => {
    const seen: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      seen.push(url);
      if (url.includes("/ohlcv/second") && url.includes("limit=1000")) {
        return jsonResponse({ error: "paid only" }, 401);
      }
      if (url.includes("/pools?")) return jsonResponse(poolBody("PoolMinute11111111111111111111111111111", "SOL / USDC"));
      return jsonResponse(ohlcvBody());
    };
    const client = new CoinGeckoClient({
      fetchImpl,
      env: { COINGECKO_API_KEY: "analyst-key" },
      publicGapMs: 0,
      proGapMs: 0,
      sleep: async () => undefined,
      backoffMs: [0],
    });
    await client.getOhlcv({
      pool: "PoolMinute11111111111111111111111111111",
      mint: SOL,
      timeframe: "second",
      aggregate: 1,
      bars: 3600,
      windowSeconds: 3600,
    });
    const minute = seen.find((url) => url.includes("/ohlcv/minute"));
    expect(minute).toContain("limit=60");
  });

  it("refuses extra public work once the queue is already past 40 seconds", async () => {
    const pending: Array<(response: Response) => void> = [];
    const fetchImpl: typeof fetch = (_input, _init) =>
      new Promise<Response>((resolve) => {
        pending.push(resolve);
      });
    const client = new CoinGeckoClient({
      fetchImpl,
      env: {},
      publicGapMs: 20_000,
      proGapMs: 0,
      sleep: async () => undefined,
      backoffMs: [0],
    });
    const mints = [
      SOL,
      "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN",
      "pumpCmXqMfrsAkQ5r49WcJnRayYRqmXz6ae8H7H9Dfn",
      "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R",
    ];
    const results = mints.map((mint) => client.getPools(mint).then(() => "ok" as const, (error: unknown) => error));
    for (let turn = 0; turn < 5; turn++) {
      await new Promise((resolve) => setImmediate(resolve));
      const batch = pending.splice(0, pending.length);
      batch.forEach((resolve) => resolve(jsonResponse(poolBody("PoolQueued11111111111111111111111111111", "SOL / USDC"))));
    }
    const settled = await Promise.all(results);
    expect(settled.some((item) => item instanceof CgHttpError)).toBe(true);
  });
});
