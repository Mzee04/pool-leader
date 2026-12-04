# Pool Leader

Which Solana pool actually discovers the price?

Pool Leader estimates a per-token **Hasbrouck information share** across the liquid DEX pools where that mint trades — PumpSwap, Raydium, Orca, Meteora, HumidiFi, ZeroFi, PancakeSwap, and whatever else clears the filters. The scoreboard ranks venues by the normalized midpoint of their information-share bounds, and shows when those bounds are tight enough to call a leader rather than a contested race.

Built for the Long Tail hackathon (CoinGecko API × Superteam), Analytics, Data & Media track.

## Setup

```bash
npm install
cp .env.example .env.local   # optional — leave the key blank to use the public feed
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). The first map for a token is paced (about one upstream call every 2.5s on the public feed) so a live demo does not trip HTTP 429. After that, the route is cached.

| Script | What it does |
| --- | --- |
| `npm run dev` | Next.js dev server |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | Vitest: synthetic leader, parity with `proto/leadlag.py`, client fallback, pool filters |
| `npm run build` | Production build |

### Environment

`.env.example`:

```
COINGECKO_API_KEY=
```

The key is read only on the server, in `src/lib/cg.ts`, and sent only as the `x-cg-pro-api-key` header to `pro-api.coingecko.com`. It is not prefixed with `NEXT_PUBLIC_`, and `.gitignore` ignores `.env*`. Leave it blank and the app uses the keyless GeckoTerminal API at 1-minute resolution. The UI badge says which one you are on: `1s (CoinGecko Analyst)` or `1m (Public Fallback)`.

On Vercel, set `COINGECKO_API_KEY` in the project environment (Production and Preview). Do not put it in the repo. The map route sets `maxDuration = 60` because a cold public fetch of six pools is paced.

## How CoinGecko API is used

CoinGecko on-chain candles are the product, not a decoration. Every number on the map is computed from them.

| | Analyst key | No key (public fallback) |
| --- | --- | --- |
| Host | `https://pro-api.coingecko.com/api/v3/onchain` | `https://api.geckoterminal.com/api/v2` |
| Auth | header `x-cg-pro-api-key` | none. `Accept: application/json;version=20230302` |
| Resolution | probe `ohlcv/second?aggregate=1`. 1h stays at 1s; 6h uses 15s aggregates; 24h uses 30s | `ohlcv/minute?aggregate=1` |

Endpoints, all under `/networks/solana`:

1. `GET /tokens/{mint}/pools?page=1` (and page 2 when the first page is full) — pool discovery.
2. `GET /pools/{pool}/ohlcv/{timeframe}` — USD closes for the tracked mint, with `currency=usd`, `token={mint}`, and `include_empty_intervals=true`. Pages of 1000 candles walk backward with `before_timestamp`.
3. `GET /tokens/{mint}` — symbol and name for a custom mint.

Startup probes one SOL/USDC pool at `timeframe=second&aggregate=1`. A 401, 403, 429, or 5xx drops the process onto the public minute feed instead of failing the demo. Requests sit in a single queue (150ms apart on the pro host, 2.2s apart on the public host) with retry/backoff on 429. Responses are cached in memory and the route sets `Cache-Control: s-maxage` (10s paid, 60s public).

Pools are kept only when the mint is the base token, liquidity and 24h volume are each above $20,000, and the quote is a USD stable (USDC, USDT, USD1, PYUSD, USDH, UXD, USDS) or wrapped SOL, matched by **canonical mint address** (a token that merely calls itself "USDC" is ignored). LST and other non-numeraire quotes (bSOL, JitoSOL, POLLY, …) are removed. A mint with fewer than two qualifying pools is gated instead of being given a fake leader. Pools that trade on less than half the bars of the requested window are dropped first, and the overlap is computed from the pools that remain. At most six pools are estimated, so every Cholesky ordering is enumerated.

## How Solana is used

The unit of analysis is a **Solana mint** and the **Solana DEX pools** that trade it. Pool addresses, DEX identifiers (Orca, Raydium, Raydium CLMM, Meteora, PumpSwap, HumidiFi, ZeroFi, PancakeSwap, …), and the OHLCV itself are Solana on-chain market data, indexed by CoinGecko’s Solana network (`networks/solana`). Custom search takes any Solana base58 mint. No wallet is required to read the map: price discovery here is a property of the pools, not of a signer.

## Methodology

Full notes live at `/methodology`. Short version:

- One shared cutoff for every pool: the window ends at the last fully closed bar (the unfinished current candle is never read), each page asks only for the bars still missing, and anything outside the window is trimmed. The page shows the window actually analysed and its bar coverage.
- One source and one resolution per analysis. If the paid feed fails on any page, the whole panel is re-read from the public minute feed; candles are never mixed.
- Log prices, reference = deepest pool. Spreads against that pool are the known cointegrating relations (law of one price).
- VECM by OLS, lag chosen by AIC. One-second samples may use a longer lag.
- **Identification gate:** before any share is shown, the app checks that every pool's price actually moved, that each spread against the reference mean-reverts (ADF, 1% level), that the adjustment matrix α has full rank, that the residual covariance is not singular, and that no Cholesky factor needed more than a tiny scale-relative ridge. If any check fails the map says "not enough evidence to name a leader" instead of ranking pools.
- **Hasbrouck information share:** fraction of efficient-price variance attributed to each pool. Because a Cholesky factor depends on ordering, the app reports the min and max over all `n!` orderings (`n ≤ 6`) and ranks by the renormalised midpoint. These are **ordering bounds, not confidence intervals**: they measure ordering ambiguity, not sampling error. Non-overlapping bounds are badged **Leader**; overlapping bounds are **Contested**.
- **Gonzalo–Granger component share:** the common-trend weights (left null of the adjustment matrix). A negative weight is flagged unreliable and the rank falls back to the information share.
- **Lead–lag:** cross-correlation of standardised returns. Positive means that pool moved first. The replay lists the largest jumps and which pool printed them first; when several pools move inside the same candle it says the order is unresolved at that resolution rather than picking one.

One-minute bars leave a lot of contemporaneous correlation, so the ordering bounds tend to stay wide. Our working **hypothesis** is that one-second bars (Analyst key) narrow them, as Hasbrouck (1995, 2003) suggests; that is not guaranteed for every token or window, and the page prints the mean bound width so you can check.

The econometrics are a TypeScript port of `proto/leadlag.py`. `npm test` checks a synthetic market where venue A sees the shock immediately, B one bar later, and C two bars later (information share of A above 0.95), and checks numeric parity with the Python prototype on a saved panel.

## API

- `GET /api/tokens` — curated mints (PUMP, SOL, JUP, PENGU, RAY) and the resolution badge.
- `GET /api/tokens?mint=<mint>` — custom Solana mint lookup.
- `GET /api/pools?token=<mint>` — filtered pools, or a clean “needs two pools” gate.
- `GET /api/map?token=<mint>&window=1h|6h|24h&res=auto` — shares, heatmap, tape, and event replay.
- `GET /api/challenge?token=<mint>` — Resolution Challenge: 1 s vs 15 s vs 60 s on the last hour, same pools and candles (Analyst key only).
- `GET /api/og?token=<mint>&window=6h` — share card (Open Graph image). The share dialog adds `card` and `sig` (the card for the result on the page, HMAC-signed with a server secret derived from `SHARE_CARD_SECRET` or the Analyst key), so the PNG is drawn from the exact numbers the page shows; without them the route builds the card from the cached analysis.

## On the page

- **Plain-English summary.** Generated from the analysis numbers: liquidity rank versus information-share rank, the leader's midpoint and ordering bounds, the reference pool, and how many model checks passed. A contested race is never described as a winner.
- **Resolution Challenge** (Analyst key only). The last finished hour of 1-second candles for the same pools, re-bucketed into 15 s and 60 s bars from the same candles and re-fitted. Shares, bounds, status, ranks and the change in mean bound width are shown side by side, including when finer bars do not help.
- **Interactive replay.** Click an event, play or step through the repricing bar by bar, and jump to it on the price chart. Pools that traded without crossing the 40% threshold are labelled separately from pools that did not trade.
- **Diagnostics.** ADF, identification, conditioning, error-correction and Gonzalo–Granger checks; sub-window re-estimates as a rough read on sampling variability (not a confidence interval); grid coverage versus traded-bar coverage; stale-price share; quote-currency caveats. Heatmap lags are hidden when |ρ| is below a per-pair threshold: the 99th percentile of the best correlation over all lags in circularly shifted copies of the same series (floored at 0.05); negative correlations that clear it are marked "inverse", not as one pool following the other. VECM lag candidates are compared by AIC on one common sample. Stale prices are split into confirmed zero-volume candles and missing candles. A "Leadership over time" chart shows the three sub-window midpoints.
- **Exports and freshness.** CSV and JSON downloads with parameters, a Refresh button, the last-analysis time, and a stale label.
- **Quota protection.** Analyses are cached (30 s on the Analyst feed, 10 min for challenges) and at the CDN (`s-maxage` 30 s on Analyst, 60 s on the public feed). The CDN cache is shared by every visitor, so it is the cheapest cross-instance guard. Each client is also rate limited (30 maps per minute, 4 uncached challenges per 10 minutes). By default those counters live in each function instance. If the project has an Upstash Redis or Vercel KV store attached (`UPSTASH_REDIS_REST_URL`/`UPSTASH_REDIS_REST_TOKEN` or `KV_REST_API_URL`/`KV_REST_API_TOKEN`), the counters become shared across instances automatically; client IPs are hashed, and any store error falls back to the in-memory limiter. No store is attached in the default deployment because that needs a new service.
- **Saved demo snapshot.** `public/demo/snapshot.json` holds a real map response and a real Resolution Challenge from this app's own API, with the capture time. The UI shows it, labelled "not live", when the live analysis errors, hits the quota, or fails the activity rule, and for the challenge when the live run is unavailable. Regenerate it with `npm run snapshot` (needs the Analyst key in `COINGECKO_API_KEY`); `SNAPSHOT_CHALLENGE_END_TS=<unix seconds>` pins the challenge hour to a specific real hour. The saved challenge hour was picked by a fixed rule from a sweep of real SOL hours (all three resolutions ran, at least three pools, estimate bounds widen from 1s to 15s to 1m, and the leading pool changes), not tuned by hand. It is a cached copy of data returned by the CoinGecko API, attributed on the page.

## Screenshots

PUMP, six-hour window, public one-minute feed. HumidiFi leads on the information-share midpoint; the bounds still overlap, so the race is contested — the one-minute sampling the page is warning about.

![Token picker and resolution badge](docs/screenshots/header.png)

![Pairwise lead-lag](docs/screenshots/heatmap.png)

![Rebased prices and the shared crosshair](docs/screenshots/tape.png)

![Share dialog and Open Graph card](docs/screenshots/share.png)

Attribution on the data views and in the footer: **Data by CoinGecko API**.

## Deploy

The app is a Next.js 15 App Router project and deploys on Vercel with no extra adapter.

1. Import the GitHub repo.
2. Framework preset: Next.js. Build command `npm run build`.
3. Add `COINGECKO_API_KEY` if you have the Analyst key. Omit it to ship the public minute feed.
4. The map route is a Node.js function (`maxDuration = 60`). A cold 24h request pages OHLCV and can take most of that minute on the public limiter; 1h and 6h are one page per pool.

## Prototype

`proto/fetch.py` is the original keyless downloader. `proto/leadlag.py` is the reference VECM / Hasbrouck / Gonzalo–Granger / cross-correlation implementation. `proto/golden.py` regenerates `src/lib/econometrics/golden.json`.

## License

MIT. Market data remains subject to CoinGecko’s API terms. The hackathon key is personal, stays out of the repo, and is not shared.
