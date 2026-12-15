# Stonklana proxy

A small Node 24 + TypeScript service that builds the app's snapshots on a schedule and serves them
as static JSON (spec §5.3, §5.5). It holds the CoinGecko key server-side; the app never sees it.

Status: the **Tokenized Stocks** snapshot and the **Stonks** list/detail snapshots (the pairing job)
are built here. `/v1/stonks` and `/v1/stonks/{slug}` return `503 {"error":"not built yet"}` until the
first pairing membership has been computed (minutes to tens of minutes on a cold keyless start).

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

Keyless pairing run (a subset of the wrappers; the full universe needs a paid key, see the pairing section):
`PAIRING_WRAPPER_LIMIT=4 pnpm start`. The first Stonks snapshot appears after the first slow-loop run
(about 40 minutes for 4 wrappers); before that `/v1/stonks` is `503`.

To point the app at it: `cd app && EXPO_PUBLIC_SNAPSHOT_BASE_URL=http://localhost:8787 npx expo export -p web -c`.

## Environment

| Variable | Default | Meaning |
|---|---|---|
| `COINGECKO_API_KEY` | unset | Optional. Set: pro host `pro-api.coingecko.com` + `x-cg-pro-api-key`, and the keyed `/onchain` endpoints replace keyless GeckoTerminal. Unset: public `api.coingecko.com` and `api.geckoterminal.com`. Never logged or served. |
| `DATA_SOURCES` | `coingecko,dexscreener` | Comma list: `coingecko` (CoinGecko + GeckoTerminal), `dexscreener`, or both. `dexscreener` alone needs no CoinGecko key or account: see spec §5.6 for what is missing in that mode. |
| `DS_MIN_INTERVAL_MS` | `250` | Minimum gap between DexScreener request starts. DexScreener documents 300 requests/minute (200 ms) on the endpoints used. |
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
| `PAIRING_MEMBERSHIP_INTERVAL_MS` | `1800000` | The slow loop (discovery + competing-pool verification). |
| `STONKS_INTERVAL_MS` | `60000` | The fast loop (pool/token refresh, list + detail snapshots). |
| `PAIRING_MIN_LIQUIDITY_USD` | `5000` | Eligibility floor: a memecoin needs a wrapper pool with at least this much liquidity (spec §5.2). |
| `PAIRING_WRAPPER_LIMIT` | `0` (all) | Scan only the N most liquid wrappers. **Keyless runs must set this** (e.g. `4`); a full-universe scan needs a paid key. Unscanned wrappers are disclosed in `coverage.notes`. |
| `PAIRING_DISCOVERY_PAGES` / `PAIRING_VERIFY_PAGES` | `10` / `10` | Pool-list pages per wrapper / per candidate (20 pools a page; 10 is GeckoTerminal's non-Analyst cap). |
| `PAIRING_CONCURRENCY` | `1` keyless, `4` keyed | Parallel competing-pool lookups (request starts are still spaced by the rate limiter). |
| `PAIRING_CATEGORY_PAGES` | `10` | Pages (250 coins) read from each CoinGecko meme category; cached 24 h. |
| `PAIRING_OHLCV_REFRESH_MS` / `PAIRING_OHLCV_MAX_PER_RUN` | `21600000` / `20` keyed, `4` keyless | How stale a pool's hourly OHLCV may get before refetch, and the cap on OHLCV calls in one fast-loop run (keeps that loop fast; series fill in over several runs). |
| `PAIRING_HISTORY_SAMPLE_MS` | `900000` | Gap between stored 24h-volume snapshots (for `volumeGrowth24h`). |
| `JUPITER_API_KEY` | unset | Optional Jupiter (portal.jup.ag) key for the swap passthrough `GET /v1/swap/order` and `POST /v1/swap/execute`. Sent as `x-api-key` server-side only; never logged or served. Keyless works but is limited to 0.5 req/s on `/order`. |
| `JUPITER_BASE_URL` | `https://api.jup.ag/swap/v2` | Swap V2 base. Must be https (or loopback for tests). |
| `SWAP_MAX_FEE_BPS` | `100` | Largest `referralFee` (integrator fee) the proxy forwards. Jupiter's own range is 50..255. |
| `SWAP_REFERRAL_ACCOUNT` | unset | Fee mode `referral` only: the one Jupiter referral account `GET /v1/swap/order` forwards; it must equal the app's `EXPO_PUBLIC_JUP_REFERRAL_ACCOUNT`. Unset = any `referralAccount`/`referralFee` is refused (400), so nobody can collect their own referral fees through our Jupiter key. |
| `SWAP_ORDER_PER_MINUTE` / `SWAP_EXECUTE_PER_MINUTE` | `30` / `10` | Per-client rate limits on the swap routes. `SWAP_TRUST_FORWARDED_FOR=1` keys them on the **last** `X-Forwarded-For` entry: set it only when exactly one trusted reverse proxy sits in front and appends the address it saw (earlier entries come from the client and can be forged). Off behind a proxy, every client shares one limit. |
| `SOLANA_RPC_URL` | `https://api.mainnet-beta.solana.com` | RPC the proxy uses for `GET /v1/swap/mint` (token decimals, cached) and, for `/build` swaps, `POST /v1/swap/simulate`, `POST /v1/swap/send` and `GET /v1/swap/status` (landing). Use a keyed endpoint in production; browsers cannot call the public one. `simulate` and `send` relay Jupiter swap transactions only (a top-level Jupiter call, plus only the compute-budget, system, token, Token-2022 and associated-token programs); anything else is refused with 400 before it reaches the RPC. |
| `SWAP_ORDER_CACHE_MS` | `4000` | Quote-only `/order` calls (no `taker`) with identical parameters share one upstream call in this window. |
| `SWAP_FEE_ACCOUNTS` | unset | Fee mode `match`: `MINT:TOKEN_ACCOUNT,...` token accounts (owned by the fee wallet) that collect our platform fee on `GET /v1/swap/route` when `/build` is used. The account's mint must be the swap's input or output mint. Unset = `/route` always answers with Jupiter's normal `/order` (we earn nothing, the user pays what jup.ag charges). Recommended: wSOL and USDC. |
| `SWAP_QUOTE_TAKER` | built-in throwaway address | Taker used only to price `/build` for quote-only requests; never signs. |
| `SWAP_STATUS_PER_MINUTE` | `90` | Per-client limit on `GET /v1/swap/status` (the app polls it while a `/build` swap confirms). |
| `SWAP_GLOBAL_PER_MINUTE` | `300` | Global ceiling, across all clients, on client-triggered upstream calls per minute: each Jupiter `/order`, `/build` and `/execute` call and each Solana RPC call (`simulate`, `send`, `status`, and the uncached part of `mint` decimals) counts once. Exceeding it returns `429` with `Retry-After` without reaching the upstream. Cached quote and mint-decimals responses do not count. |
| `UNDERLYING_FEED` | `none` | `none`: `underlyingPrice: null`, `marketSession: 'unknown'`. `yahoo`: Yahoo chart price + Pyth Hermes keyless market hours. |
| `OTA_DIR` | `data/ota` | Root of the published OTA tree: `manifests/<channel>/<runtimeVersion>/android/current.multipart` (pointer symlink → versioned pre-signed file) plus flat immutable `assets/<md5key>.<ext>`. Written only by `deploy/publish-ota.sh`; deploy rsync excludes `data/`, so deploys never wipe published updates. |
| `OTA_ENABLED` | `true` | Serves `/ota/manifest` + `/ota/assets/*` (self-hosted Expo Updates, spec `specs/tickets/ota-updates.md`). `false` 404s both. |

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

## The pairing job (Stonks snapshots)

D1 was negative (no API exposes `/en/stonks`), so this is the D2 fallback from `research/spike-d1-d2-pairing.md`,
as two scheduler jobs that each have their own overlap guard:

**Slow loop, `pairing-membership` (default every 30 min; `src/jobs/pairing.ts`).** Persists the membership to
`data/cache/pairing-membership.json`.

1. `tokens/multi` over every mapped wrapper: Solana reserve, to rank wrappers. `PAIRING_WRAPPER_LIMIT` keeps the N most liquid.
2. Each scanned wrapper's pools, paginated to the page cap (a wrapper that fills 10 pages is recorded as truncated).
3. Candidates are the counterparties of those pools, wrapper on **either** side. Dropped: wrapper-vs-wrapper pools, mints on the canonical denylist (wSOL, stables, LSTs, BTC/ETH wrappers; matched on mint, never symbol), reserve-outlier pools, and anything whose best wrapper pool is under the floor.
4. `tokens/multi` over the candidates for name, symbol, image, token-level market cap and CoinGecko id. A candidate with a CoinGecko id is kept only if the id is in the `meme-token` / `solana-meme-coins` category (read from CoinGecko, cached 24 h; if the lists are unavailable every CoinGecko-listed token is treated as a non-meme and that is disclosed).
5. The competing-pool lookup: every pool of the candidate across Solana, paginated. A listing that ends on the page cap, or fails, is **unverified**: the candidate is excluded, counted in `coverage.unverifiedPairings` and disclosed.
6. The pool with the largest USD reserve wins (equal reserves: lowest pool address). The candidate qualifies iff the winner's other side is a mapped wrapper; it is assigned to that wrapper's stock, once.

**Reserve-outlier guard.** A pool with at least $100k reserve and 24h volume below 0.01% of its reserve is ignored in every role (recorded example: `SOLOMON / GLDx`, $32.8M reserve, $0.73 volume). Ignored pools are counted in the coverage notes. The fast loop applies the same guard to live figures.

**Fast loop, `stonks` (default every 60 s; `src/jobs/stonks.ts`).** `pools/multi` for the winning pools (primary: a failure aborts the build and the last snapshots keep being served), `tokens/multi` for the member coins (failure: price and market cap null, disclosed), then it builds the list plus one detail snapshot per mapped stock, publishes the details and finally the list. Wrapper price and 24h change are read from the published Tokenized Stocks snapshot (same staleness and divergence guards), from the most liquid wrapper that has a price, named in `priceWrapper` with its mint and issuer; this loop spends no CoinGecko call on prices. `observedFrom` is the oldest of the GeckoTerminal fetch and the wrapper snapshot's `observedFrom`.

**Field rules.**
- `volume24h`, `liquidity` (list, detail, per coin) are **paired-pool** metrics: each memecoin's main pool, summed once per pool. Labelled as such in `coverage.notes`.
- `memeMarketCap`: sum of **token-level** market caps GeckoTerminal actually reports; a coin without one is `null` (never FDV, never pool-level mcap), and `coverage.notes` says how many are unknown.
- `holders`: always `null` (only available at one call per coin).
- Coin `change24h`: the main pool's 24h change when the coin is the pool's base token; `null` when it is the quote (the data has no honest figure), counted in the notes.
- Detail `coins` are the top 50 by market cap (then by volume); `totalPaired` is the full count. The list only includes stocks with at least one pair; every mapped stock has a detail snapshot.
- `coverage.complete` is `false` whenever there is any note (there always is: the floor and paired-pool disclosures).

**History (`src/jobs/pairing-history.ts`, `data/cache/pairing-history.json`).**
- `volumeGrowth24h`: every 15 min the fast loop stores each paired pool's 24h volume (kept 26 h). Growth is `(Σ now / Σ 24h ago - 1) * 100` over the pools present in both, using the snapshot nearest 24 h old (within 30 min). It is `null` for the first 24 h, and when the earlier sum is zero. Pools that joined since are left out and counted in the notes.
- `activity7d`: seven points, oldest first: the rolling 24h volume of the **current** paired pools ending 144 h, 120 h ... 24 h ago (from hourly pool OHLCV, one call per pool, refreshed every 6 h), then the live 24h volume. This is a **constant-membership back-cast** (today's pairs applied retroactively); the notes say so. The proxy returns `null` for board activity if any current pool fails its health check, lacks live volume, has history older than 24 hours or lacks any hourly volume in the six historical windows. This also hides “Volume vs usual.” Per-coin `sparkline7d` is the same OHLCV's hourly closes (candidate side) plus the live price; `[]` until fetched.

**Upgrade note.** On load the proxy discards cached hourly series without the `sparse` marker because earlier versions filled gaps with zero. The `history.legacy_series_discarded` warning gives the count. The proxy retains the separate 24h volume snapshots. Board activity, coin sparklines and history-based image stats may disappear until the normal OHLCV refresh repopulates the cache, subject to the per-run request limit.

### Measured job duration and request budget (pairing)

Keyless, one residential IP, 2026-10-22, `PAIRING_WRAPPER_LIMIT=4` (CRCLx, the Anthropic PreStock, NVDAx, SPYx: the four most liquid; of 67 mapped wrappers 51 have Solana liquidity), $5k floor, GeckoTerminal at one request per 15 s:

| | Requests | Duration |
|---|---|---|
| Slow loop (one full run) | 124 GeckoTerminal (1 wrapper-reserve screen, 40 discovery pages: all 4 wrappers hit the 200-pool cap, 2 candidate-metadata, 81 competing-pool pages for 61 candidates) + 20 CoinGecko (meme-category pages) = 144 | 2,418 s (40 min). 695 counterparties, 68 above the floor, 61 verified, 60 qualified, 1 lost, 1 unverified, 6 classified out |
| Fast loop (one run, 60 paired pools) | 8 (2 `pools/multi`, 2 `tokens/multi`, 4 OHLCV) | 124-186 s, i.e. **over the 60 s target keyless** (request starts are spaced 15 s apart, and the Tokenized Stocks job shares the limiter) |

Extrapolation to the full universe (about 31 liquid xStocks plus PreStocks; spike D2 section 4): about 1,000 requests per slow run. Keyless that is hours (about 3.5 h at the observed 4.7 requests/min), so the full universe needs a paid key. The fast loop costs `ceil(pairs/30)` `pools/multi` + `ceil(pairs/30)` `tokens/multi` + at most `PAIRING_OHLCV_MAX_PER_RUN` OHLCV calls: with 600 pairs, 40 + 20 = 60 calls per minute plus the OHLCV refresh (about 100 per hour on average), i.e. about 2.7M calls a month: Lite or above at a $5k floor; at a $10k floor roughly a third of that. On a 500 calls/min plan the fast loop is a few seconds, so the 60 s target holds there; credits, not rate, are the constraint (spike D2 section 3). Set `PAIRING_CONCURRENCY` above 1 with a key. A restart reuses a persisted membership younger than one interval instead of rescanning.

### Field rules (spike D3)

- `marketCap`: CoinGecko, **all chains**; `null` when 0 or absent. `totals.marketCap` is the sum over distinct CoinGecko ids.
- `volume24h`: GeckoTerminal token-level, **Solana**. `totals.volume24h` subtracts shared-pool overlap; `totals.volumeCoverage` says how many wrappers had data.
- Price, 24h change and the 7d series are CoinGecko asset-wide; null if the row is stale or GeckoTerminal disagrees by more than 5%.
- `observedFrom` = oldest of the CoinGecko `last_updated` values used and the GeckoTerminal fetch time. The underlying equity's own time is per row in `underlyingObservedAt` (a closed market is legitimately old).
- Anything unavailable is `null` with a `coverage.notes` entry. Nothing is guessed, zeroed or substituted.

### Logging vocabulary

`refresh.ok` (published or unchanged), `refresh.empty` (a valid empty result, published), `refresh.failed`
(nothing published, last snapshot still served), `run.skipped_overlap`, `run.failed`, `upstream.retry`.

## Community features and local weekly recaps

`GET /v1/flags` serves independent `imageGenerator` and `community` switches. Set
`IMAGE_GENERATOR_ENABLED=true` or `COMMUNITY_ENABLED=true` in the proxy environment and restart
to enable one. Both default off. The app polls while focused and fails closed on errors.
Keep `LATEST_PUBLISHED_WEEK` unset until a reviewed page is actually live. Set it to its ID
after deployment to show the archive and latest recap links on the board. The app also checks
the UTC window. The board shares the existing occasional push opt-in. Nothing schedules or sends
a new weekly notification.

The general edition covers the overall mapped Solana tokenized market first and paired memes second.
It never reads a watchlist. Use only the subscriber’s own selected names and associated pairs for any
future personalized AI edition. Existing watchlist notifications are a separate data-only workflow.

Run in `proxy/` with Node 24, dependencies installed and DejaVu Sans available for preview rendering.
The CLI reads the local .env if present. It uses the current pairing job's Solana membership cache
beside SNAPSHOT_DIR, plus the configured CoinGecko or keyless GeckoTerminal client. Let the existing
proxy refresh membership first. Membership older than two configured discovery cycles
(PAIRING_MEMBERSHIP_INTERVAL_MS) is stale. A missing, future, stale or empty list blocks publication.

```sh
pnpm recap build 2026-q4-w10 --dry-run
pnpm recap build 2026-q4-w10 --clean
pnpm recap stocks 2026-q4-w10
pnpm recap preview 2026-q4-w10
pnpm recap archive
```

`preview` writes drafts and the production HTML, SVG and PNG to `data/recaps/preview/<id>/`.
It never creates a review, approval or archive entry. The same freshness, coverage and copy checks
apply. Partial previews show complete pool observations alphabetically and list the gaps. They
withhold rankings. The payload includes scan coverage and per-pool USD volume in `moves`.
Regenerate older drafts before review because the payload format changed.

Dry runs live only under `data/recaps/dry-run/<id>/`. Clean up each experiment with the same
week ID. The archive command prepares a local pending page even before the first review.
Weeks are 7-day UTC blocks counted from the quarter's first day, so Q1 week 1 is January 1–7. A week
only exists if it fits inside its quarter. The 1–6 leftover days at a quarter's end (Q1 has Mar 26–31,
Q3 and Q4 have one day) belong to no recap week. January 1–7, 2027 is the first eligible week. On or after January 8 UTC:

```sh
pnpm recap stocks 2027-q1-w1
pnpm recap build 2027-q1-w1
# Optional AI editorial pass, described below
pnpm recap brief 2027-q1-w1
# Ask Codex to write response.json before continuing.
pnpm recap edit 2027-q1-w1
# Stop here. A person reads payload.json, page.txt, reddit.md and x.txt in data/recaps/review/2027-q1-w1/.
# Only after approval, record the review and render locally.
pnpm recap review 2027-q1-w1
pnpm recap publish 2027-q1-w1
```

### Overall market and reporting

Run `stocks` once for a completed week before generating the overall edition. This explicit collection step
uses public, keyless DEX Screener token batches and GeckoTerminal base-side USD candles. Allow several
minutes. It saves requests under `data/recaps/stocks/<id>/` and resumes from those files. Use a new
input directory by moving the old one aside to refresh pool selection or incomplete responses.
The collector checks the full mint map and takes the first wrapper per name, in map order, with a
complete pool sample. Coverage is by mapped name, including ETFs and private-market products. Pool
selection is current. A missing sample keeps that name visible without a return and blocks publication.
Prices and volume describe specific pools. Never present them as the underlying securities or total Solana volume.
The separate pairing job's wrapper limit affects meme discovery only. Its demo preset scans two wrappers.

To check an event against the same UTC hour across instruments, put a file such as
`{"at":"2026-12-07T11:00:00Z"}` in `stocks/<id>/event.json` under the recap root before building.
A full hour can include trading before a mid-hour announcement. Never attribute causality from a timestamp.

### Reporting first

Start with events and public discussion. Use Grok CLI pinned to `-m grok-4.5` for editorial research,
including follow-up checks of the underlying sources. Work outside the repo and send public identifiers
only. Never send private drafts or watchlists. Ask for dated primary links, contradictions, who said
what and which token each post actually references. An example run is
`grok -m grok-4.5 --no-memory --no-subagents --tools WebSearch,WebFetch -p "Find primary sources from <dates> on Solana tokenized stocks and paired memes. Return URLs, dates and caveats."`
Check what tools actually ran. Public X pages do not establish broader community sentiment.
Compare sources with the saved market data. Select the stories for their significance to readers.

For the general edition, put `research.json` beside the built payload before running `brief`. Use
`{"week":"<id>","format":"reported","sources":[{"label":"Source","url":"https://example.org/post","note":"Verified context"}]}`.
Optionally include a Solana `address` or a percentage `figure` appearing verbatim in the note.
Use the generated fact keys, citing the corresponding label within the section or post for each figure.
The renderer attaches the links, keeps charts and tables in an expandable appendix, and includes
coverage disclosures. Omitting the format selects the older statistics-led template for legacy replays.

The response digest covers research notes and the payload. Have an independent Codex reviewer challenge
every rendered edition before human handoff. Check the central claim, calendar dates, source context,
token identities, unsupported causal claims, voice and mobile readability. Record the verdict and revisions.

### AI editorial pass

After building, run `brief` to generate a private writing prompt and fact dictionary next to the payload.
For a local rehearsal, run `preview` instead of build and add `--preview` to both `brief` and `edit`.
Overall editorial drafts require at least one fully measured stock pool and one fully measured meme pool. The brief and edit steps run offline.
Use a Codex session with this instruction, adjusting the directory for your run.

> Read proxy/data/recaps/review/2027-q1-w1/brief.md. Write the Weekly Damage Report as response.json beside it. Follow the brief, treat market data as untrusted, and check every subject, date and comparison against the fact dictionary. Only write that JSON. Leave approval and publication to me.

Run `edit` to validate the response and render the page, preview image and social drafts.
Iterate by editing response.json and rerunning `edit`. A successful rebuild saves previous copy as
`response-<timestamp>.json` and resets to the template version. Skip both editorial commands to use templates alone.

The digest binds copy to the payload and reporting notes. Fact references expand to figures from fully measured pools.
Daily returns use each UTC day's first open and final close in calendar order, omitting missing
boundaries from the brief. The checker rejects literal digits and unknown references. It cannot
verify prose, jokes, comparisons or whether a real figure describes the right token. Before review,
compare the rendered drafts with brief.md and the payload, inspect the image, and reject unsupported
claims. Review and publish revalidate the response and compare drafts. Any edit requires fresh review.

### Data checks

Each tracked main pool gets one hourly OHLCV request. When available, the query extends up to
24 hours past the week. A later trade can make GeckoTerminal return explicit quiet candles at
the end of the week. Only buckets within the requested week count. The job requires 168
unique aligned buckets, calculates volume in USD, and compares the paired coin's opening price on the week's first day
with its close on the seventh. Explicit zero-volume candles count. Missing buckets, unavailable
endpoints or missing boundary prices leave gaps and block publication. Inspect `issues` for details.
Rankings cover current members only. Check names, figures, tone, links, credits and disclosures by
hand. If changes are needed, fix the generator or inputs and rebuild.

The draft checker scans the full generated text, including symbols. A featured coin named
`HOLD` or `LONG` can stop the build with `Review investment language`. No new drafts are written
on that failure. Treat any existing files as an earlier build and investigate before retrying.
Approval covers the exact payload and generated files. Even a failed rebuild invalidates it. There is no social API call or scheduler.

**Deployment blocked on owner.** Keep `data/recaps/` private. Before public use confirm the week
convention, paid plan, written permission for derived data, archives and social images, attribution
(including standalone PNGs, which cannot hold live hyperlinks), licensed underlying feed, and
[release checks](../docs/legal/community-release.md). The SVG preview and HTML have live links.
After clearance the site operator can overlay only the `week/` and `weeks/` trees from
`data/recaps/publish/` on the static site root, retaining earlier weeks on each deployment.
The host's directory indexes serve /week/<id> and /weeks without a site build. Keep those trees
in subsequent landing-page deployments too. Never upload review or dry-run files. Verify both
routes and X and Reddit link previews on the approved host before enabling links or posting.

## Android watchlist pushes

Deploy the proxy before rolling out the updated app. With recaps disabled, subscribe returns
503 and unsubscribe remains available. The client supplies a 32-byte random installation credential
as 64 lowercase hex characters on registration and subsequent writes. Only its SHA-256 digest
is stored alongside the token. The first registration binds the credential. This does not
prove possession of an Expo token before that first registration.

On startup the service migrates the legacy JSON file in one transaction to
`${PUSH_TOKENS_PATH}.sqlite` (by default `data/push-tokens.json.sqlite`) and unlinks the old
file after commit. Back up the private data directory before rollout. Older JSON-only builds
cannot read SQLite. Legacy registrations support opt-out only. Switch off and back on to
bind a credential. Keep the database and its journal private and run one proxy instance per database.

The store admits up to 10,000 registrations and the handler accepts 64 concurrent writes.
The server prunes records older than 180 days at startup, registration and recipient listing.
An active installation renews after 30 days even if its watchlist is unchanged.
Every registration replaces the watchlist while preserving the last delivery time.
Omitting the list or sending an empty array restores the generic recap.

The existing `PUSH_RECAPS_ENABLED` flag defaults to off. The job checks subscriptions every
`PUSH_RECAP_INTERVAL_MS` (daily by default). A starred list is eligible on its first run and
at least seven days after the last accepted push. It uses rolling snapshot figures independently
of the public calendar-week archive and social drafts. The push shows up to three available
highlights in watchlist order. A labeled 24h figure fills gaps in seven-day history. When no
star has a usable figure, delivery waits for a later run.

### Review personalized pushes before delivery

`PUSH_PERSONALIZED_REVIEW=1` is the default. The master switch
`PUSH_RECAPS_ENABLED` still defaults to off. With both on, each due personalized
notification waits for individual approval in the private push database.
**Generic recaps for empty watchlists go straight to Expo.**

On the proxy host, use the service account and the same working directory and
`PUSH_TOKENS_PATH` as the service. The commands below assume the default database
path. Replace ID with the UUID of a pending row and choose one decision per row.

```sh
cd /opt/stonklana/proxy
sudo -u stonklana ./node_modules/.bin/tsx src/push-review.ts list
sudo -u stonklana ./node_modules/.bin/tsx src/push-review.ts approve ID
sudo -u stonklana ./node_modules/.bin/tsx src/push-review.ts reject ID
```

From a development checkout the equivalent command is `pnpm push:review list`.
Keep previews private. They show the exact title and body, including starred symbols,
alongside the review ID, state and UTC expiry. They omit device tokens.

- Approval authorizes a **real send**. The proxy checks every minute and claims
  up to 100 approved messages per check. Only Expo acceptance advances the weekly clock.
  A claimed message is never automatically retried after an uncertain delivery.
- Drafts expire 24 hours after generation, even if approved. Rejection blocks that
  draft. A later scheduled run can create a fresh draft after expiry. Changing stars
  or unregistering invalidates the queued message. An in-flight send cannot be recalled.
- To automate after QA, set `PUSH_PERSONALIZED_REVIEW=0` and restart the proxy.
  This clears the queue and the startup run can immediately send newly generated
  recaps to eligible users, including those whose drafts were rejected. To stop
  all sends and discard reviews, disable `PUSH_RECAPS_ENABLED` and restart.

## OTA updates (Expo Updates, self-hosted)

`GET /ota/manifest` serves the complete pre-signed multipart file the request headers
name (`expo-channel-name` default `production`, `expo-runtime-version`,
`expo-platform`); nothing published for that triple is a `204`, a directive refused to a
JSON-only client is a `406`. `GET /ota/assets/<md5key>.<ext>` serves immutable,
content-addressed assets. The server reads fresh from `OTA_DIR` per request, so a
publish needs no restart.

Publishing runs only from the operator machine (AWS KMS signs, the VPS holds no key):

```
deploy/publish-ota.sh "what changed"            # export, KMS-sign, upload, flip pointer
deploy/publish-ota.sh --rollback-to <updateId>  # re-point at an earlier published update
deploy/publish-ota.sh --rollback-to embedded    # signed rollBackToEmbedded directive
```

Design, decisions and the storage layout: `specs/tickets/ota-updates.md`.
