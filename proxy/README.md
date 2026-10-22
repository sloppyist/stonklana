# Stonklana proxy

A small Node 24 + TypeScript service that builds the app's snapshots on a schedule and serves them
as static JSON (spec §5.3, §5.5). It holds the CoinGecko key server-side; the app never sees it.

Status: the **Tokenized Stocks** snapshot is built here. `/v1/stonks` and `/v1/stonks/{slug}` return
`503 {"error":"not built yet"}` until the pairing job lands (`src/jobs/stonks.ts`).

**Do not deploy or expose this publicly yet.** Public exposure needs (1) a paid CoinGecko plan,
(2) the D4 items: CoinGecko's written answer on a public derived snapshot (`research/spike-d4-attribution.md`),
"Data provided by CoinGecko" attribution in the app, and (3) the underlying-equity feed replaced by a
licensed one (see `UNDERLYING_FEED` below). The server binds to `127.0.0.1` by default for that reason.

## Run locally

```sh
cd proxy
pnpm install
pnpm dev            # tsx watch src/main.ts; listens on http://127.0.0.1:8787
curl localhost:8787/v1/tokenized-stocks
curl localhost:8787/healthz
pnpm typecheck && pnpm test
```

On start it reads the mint map, runs shared-pool discovery once, builds and publishes the first
snapshot, then repeats on the intervals below. Keyless, the first snapshot takes a few minutes
(requests are spaced to respect the shared per-IP limits). Snapshots are written to
`data/snapshots/*.json` (gitignored) and served byte-for-byte.

To point the app at it: `cd app && EXPO_PUBLIC_SNAPSHOT_BASE_URL=http://localhost:8787 npx expo export -p web -c`.

## Environment

| Variable | Default | Meaning |
|---|---|---|
| `COINGECKO_API_KEY` | unset | Optional. Set: pro host `pro-api.coingecko.com` + `x-cg-pro-api-key`, and the keyed `/onchain` endpoints replace keyless GeckoTerminal. Unset: public `api.coingecko.com` and `api.geckoterminal.com`. Never logged or served. |
| `COINGECKO_KEY_TIER` | `pro` | `demo` sends `x-cg-demo-api-key` to the public host (Demo plan keys). |
| `MINT_MAP_PATH` | `../app/constants/mint-map.json` | The supported universe. Tokenized Stocks = one row per wrapper. |
| `SNAPSHOT_DIR` | `data/snapshots` | Where published files live. |
| `HOST` / `PORT` | `127.0.0.1` / `8787` | Bind address. Loopback unless you decide otherwise. |
| `TOKENIZED_INTERVAL_MS` | `600000` keyless, `120000` keyed | Snapshot cadence. See below. |
| `DISCOVERY_INTERVAL_MS` | `900000` | Shared-pool discovery (the slow job, D3 step 5). |
| `DISCOVERY_PAGES` / `DISCOVERY_MAX_CALLS` | `1` / `12` keyless, `120` keyed | Pool-list pages per wrapper, and a hard cap on requests per discovery run. Wrappers not reached are disclosed in `coverage.notes`. |
| `CG_MIN_INTERVAL_MS` / `GT_MIN_INTERVAL_MS` | `12000` / `15000` keyless, `250` keyed | Minimum gap between request starts per upstream. Retries honour `Retry-After` and back off. |
| `MAX_QUOTE_AGE_MS` | `3600000` | A CoinGecko row older than this publishes null price/change/market cap/series. |
| `PRICE_DIVERGENCE_MAX` | `0.05` | Price is withheld (null) when GeckoTerminal and CoinGecko differ by more than this fraction (D3: split/scaled-token artefacts). |
| `UNDERLYING_FEED` | `none` | `none`: `underlyingPrice: null`, `marketSession: 'unknown'`. `yahoo`: Yahoo chart price + Pyth Hermes keyless market hours. |

### `UNDERLYING_FEED=yahoo` is for private testing only

Yahoo's data is unofficial and its terms forbid redistribution; Pyth equity price feeds are
private-beta (spike D3/D4). It must stay `none` for any public release until it is replaced by a
licensed feed. The proxy logs `underlying.private_testing_only` whenever it is on.

## Cadence vs CoinGecko plan credits

One Tokenized Stocks snapshot is ~1 CoinGecko markets call plus `ceil(wrappers / 30)` token calls
(+1 refresh of shared pools); discovery adds up to `DISCOVERY_MAX_CALLS` per run (spike D3 §6, D1/D2
§plans). About one credit per call is assumed (not verified without a key). Pick the cadence the
plan can fund:

| Plan | Realistic `TOKENIZED_INTERVAL_MS` |
|---|---|
| Keyless (shared per-IP limits; do not run from shared serverless egress) | minutes (default 10 min) |
| Demo (10k credits/month, 100/min) | about 5 min |
| Basic (100k credits/month) | about 90-120 s |
| Analyst (500k credits/month) | 60 s |

The pairing job (60 s target for the Stonks screens) has a much larger budget; see `research/spike-d1-d2-pairing.md`.
**Deploying requires a paid CoinGecko plan plus the D4 items above**; keyless GeckoTerminal from a
hosted IP is not dependable.

## How it works

- `src/main.ts` wires config, upstream clients, jobs, the scheduler and the HTTP server.
- `src/scheduler.ts`: interval runner; each job has an in-flight guard (overlapping ticks are skipped and logged `run.skipped_overlap`).
- `src/publish.ts`: atomic publish (temp file, fsync, rename). `snapshotId` is a hash of the content (not of `generatedAt`), so it changes only when the content does; a content-identical rebuild leaves the file untouched. A build that throws never reaches `publish`: the last good file is served byte-identical with its original `snapshotId`, `generatedAt` and `observedFrom`, so staleness keeps advancing in the app. Failures are logged server-side only.
- `src/server.ts`: `GET /v1/tokenized-stocks`, `/v1/stonks`, `/v1/stonks/{slug}` (404 for a slug not in the mint map), `/healthz`; CORS for GET. Serves published files only, never builds on a request. Only derived fields are served; upstream responses are never passed through (D4).
- `src/upstream/`: rate-limited retrying clients (`http.ts`, `coingecko.ts`, `geckoterminal.ts`, plus `yahoo.ts`/`pyth.ts` for the private underlying feed).
- `src/jobs/tokenized-stocks.ts`: the snapshot build. `src/jobs/shared-pools.ts`: finds pools trading two wrappers so volume is counted once.
- `src/links.ts`: outbound CoinGecko URLs exist only for ids that the mint map names AND CoinGecko's API returned (and GeckoTerminal agrees on); otherwise `coingeckoUrl` is `null`.

### Field rules (spike D3)

- `marketCap`: CoinGecko, **all chains**; `null` when 0 or absent. `totals.marketCap` is the sum over distinct CoinGecko ids.
- `volume24h`: GeckoTerminal token-level, **Solana**. `totals.volume24h` subtracts shared-pool overlap; `totals.volumeCoverage` says how many wrappers had data.
- Price, 24h change and the 7d series are CoinGecko asset-wide; null if the row is stale or GeckoTerminal disagrees by more than 5%.
- `observedFrom` = oldest of the CoinGecko `last_updated` values used and the GeckoTerminal fetch time. The underlying equity's own time is per row in `underlyingObservedAt` (a closed market is legitimately old).
- Anything unavailable is `null` with a `coverage.notes` entry. Nothing is guessed, zeroed or substituted.

### Logging vocabulary

`refresh.ok` (published or unchanged), `refresh.empty` (a valid empty result, published), `refresh.failed`
(nothing published, last snapshot still served), `run.skipped_overlap`, `run.failed`, `upstream.retry`.
