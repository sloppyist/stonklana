# Stonklana

A mobile-first Expo / React Native app (Android and web) that connects stocks, the memecoins paired with them on Solana, and tokenized stocks. It has three screens over one snapshot contract:

- `/`: stocks ranked by paired-memecoin activity.
- `/stonks/<slug>`: a stock's main-liquidity pairing view, one static page per supported stock.
- `/stocks`: tokenized stocks on Solana.

Market data comes from CoinGecko and GeckoTerminal, and is attributed on every screen and in the about sheet. The app never calls CoinGecko directly: it reads precomputed snapshots (spec §5.5) from the proxy in `proxy/`. Browsing needs no wallet. Optional swaps require wallet approval.

## Run

From this directory:

```sh
pnpm install --frozen-lockfile
pnpm web
```

## Data source

| Variable                            | Effect                                                                                                                         |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `EXPO_PUBLIC_SNAPSHOT_BASE_URL`     | Origin of the snapshot proxy in `proxy/`. **Required for every real build.** All three screens read `${BASE_URL}/v1/...`.      |
| `EXPO_PUBLIC_SNAPSHOT_FIXTURE_MODE` | Demos and tests only: serve bundled fixtures in `ok`, `fail`, `empty`, `stale` or `unknown-age`. Ignored if a base URL is set. |

## Swaps

Production releases pin both origins to `https://api.stonklana.com`. Use the scripts under
`deploy/` for distribution. Android releases require the release Gradle properties and must
match the certificate listed in `site/.well-known/assetlinks.json`.

The wallet is only asked to sign single-signer v0 Jupiter RouteV2 exact-input messages
that pass the checks in `features/swap/verify.ts`. The proxy requests Metis routes.
Sponsored transactions, other layouts, tips, unexpected instructions and unverifiable
lookups are blocked. The app independently reads public mint and lookup accounts via
Solana mainnet RPC on Android with PublicNode as a fallback for network outages. Web uses PublicNode. The RPC provider sees the IP and public
account queries. This check does not submit a transaction. An RPC outage prevents signing.

For locally assembled RPC routes on Android, the client saves a pending marker before asking the wallet
to sign and send. It checks the returned signature against the reviewed message and polls the network
before reporting success. When a wallet appends assertion instructions, the client sends the public
transaction ID to PublicNode and compares the signed on-chain swap with the reviewed instructions.
This comparison is only for reconciling receipts and cannot authorize a submission. A lost wallet reply requires manual review. The client never resubmits.
Web and Jupiter-managed orders save the verified signature locally before submission. A pending
result can be checked again after reopening the sheet. Verify the outcome in the wallet
before clearing an unresolved signature. Do not repeat a swap on the assumption that a timeout means failure.

| Variable                           | Effect                                                                                                                                                                                                                   |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `EXPO_PUBLIC_SWAP_BASE_URL`        | Proxy origin for `/v1/swap/*`. Defaults to `EXPO_PUBLIC_SNAPSHOT_BASE_URL`. With neither, Buy buttons are hidden.                                                                                                        |
| `EXPO_PUBLIC_SWAP_FEE_MODE`        | `match` (default): compares expected output and minimum output against the supported Jupiter order. `referral`: Jupiter referral fee. `none`: no Stonklana fee. Needs `SWAP_FEE_ACCOUNTS` on the proxy to earn anything. |
| `EXPO_PUBLIC_JUP_REFERRAL_ACCOUNT` | `referral` mode only: Jupiter referral account that receives the integrator fee. Unset: no Stonklana fee is requested or shown.                                                                                          |
| `EXPO_PUBLIC_JUP_FEE_BPS`          | Fee in basis points, default `50` (0.5%). Clamped to 50..100 in code. Ignored outside `referral` mode.                                                                                                                   |

The Jupiter API key lives only in the proxy (`JUPITER_API_KEY`, see `proxy/README.md`). Design and owner setup steps: `docs/superpowers/specs/2026-11-04-stonklana-swaps-design.md`.

The transport is chosen once, in `features/snapshot/default-transport.ts`: a base URL means HTTP; otherwise an explicit, valid fixture mode means fixtures; otherwise every request fails with a "No snapshot source configured" error and the screens show their error state. A build never falls back to sample data silently.

Copy `.env.example` to `.env` for local development. The development value is the proxy running locally:

```sh
(cd ../proxy && pnpm start)   # serves http://localhost:8787
EXPO_PUBLIC_SNAPSHOT_BASE_URL=http://localhost:8787 pnpm web
EXPO_PUBLIC_SNAPSHOT_FIXTURE_MODE=stale pnpm web   # demo a state without a proxy
```

`EXPO_PUBLIC_*` values are inlined at bundle time and Metro caches the result. After changing one, restart with a cleared cache (`pnpm web` then `r`, or `npx expo start --clear`), and for a static build run `npx expo export -p web -c`; a plain `pnpm web:build` can reuse the old value.

With HTTP there is nothing to pre-render from, so the static export's pages ship skeletons and fill in on load. CI builds with a placeholder URL (`https://snapshots.invalid`); the build is not deployed.

The fixture transport (`fixture-transport.ts`, `fixtures.ts`) is test material. On an Android device `localhost` is the phone, not your machine: use your LAN address or `adb reverse tcp:8787 tcp:8787`.

## Local image generator

Start the local proxy with `IMAGE_GENERATOR_ENABLED=true` to test the image editor. The app caches `GET /v1/flags` in memory and checks it each minute on a focused screen. Missing, failed or expired flags hide both the stock and coin controls. Rebuild the native client after installing the picker and gallery packages. Public rollout remains blocked on the licensing and device checks in the [community plan](../specs/tickets/community-recaps-and-image-generator.md).

Choose a stat on the detail screen. The stock editor matches its priced wrapper by mint for all-chain market cap and Solana 24h volume. Stock week move stays hidden because the wrapper sparkline has no timestamps to verify coverage. Board rank follows the board’s paired-volume sort. Volume vs usual compares paired volume over the last 24 hours to the mean of the preceding six daily windows. The coin editor uses the token’s cap, its pool’s 24h volume, and the coin’s 24h change minus the wrapper’s change in percentage points. Its week move needs 169 consecutive completed hourly closes. Older proxy caches with zero-filled gaps need to refresh before history-based stats return.

The card exports a 1200 × 1000 PNG. The [system picker](https://docs.expo.dev/versions/v57.0.0/sdk/imagepicker/) selects a local photo. Keep copyrighted candidates, starting with Stonks, outside the bundle until cleared. Record each cleared asset and its source in `features/generator/templates.ts`. See [sharing checks](../docs/community-sharing.md) for the save and manual attachment flow.

## Checks

```sh
pnpm exec tsc --noEmit
pnpm lint:check
pnpm format:check
pnpm test
pnpm web:build
```

`pnpm android` requires a configured Android SDK and device/emulator. The web build's phone layout is not a substitute for an Android runtime check.

## Layout

- `features/snapshot/`: contract types, client, transports (HTTP and fixture) and query hooks.
- `features/market/`: the three screens, the shared frame and UI. `sample-data.ts` is the source of the bundled fixtures and of test data.
- `features/wallet/`: the native/web wallet integration used for swaps; its invariants are in `AGENTS.md`.
- `constants/theme.ts`: palette and typography.

## Template provenance

Based on `mobile/expo-kit-minimal` from [solana-mobile/templates PR #63](https://github.com/solana-mobile/templates/pull/63), commit `055ea55002e3f13f17a0c2fd2115c02cf322e469`, including its native/web wallet seam and polyfills.
