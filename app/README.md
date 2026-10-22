# Stonklana

A mobile-first Expo / React Native app (Android and web) that connects stocks, the memecoins paired with them on Solana, and tokenized stocks. It has three screens over one snapshot contract:

- `/`: stocks ranked by paired-memecoin activity.
- `/stonks/<slug>`: a stock's main-liquidity pairing view, one static page per supported stock.
- `/stocks`: tokenized stocks on Solana.

Market data comes from CoinGecko and GeckoTerminal, and is attributed on every screen and in the about sheet. The app never calls CoinGecko directly: it reads precomputed snapshots (spec §5.5) from the proxy in `proxy/`. There are no wallet prompts or trades.

## Run

From this directory:

```sh
pnpm install --frozen-lockfile
pnpm web
```

## Data source

| Variable                            | Effect                                                                                                  |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `EXPO_PUBLIC_SNAPSHOT_BASE_URL`     | Origin of the snapshot proxy in `proxy/`. When unset, the app serves bundled fixtures instead.          |
| `EXPO_PUBLIC_SNAPSHOT_FIXTURE_MODE` | Fixture behaviour when no proxy is configured: `ok` (default), `fail`, `empty`, `stale`, `unknown-age`. |

```sh
EXPO_PUBLIC_SNAPSHOT_BASE_URL=http://localhost:8787 pnpm web
EXPO_PUBLIC_SNAPSHOT_FIXTURE_MODE=stale pnpm web
```

`EXPO_PUBLIC_*` values are inlined at bundle time and Metro caches the result. After changing one, restart with a cleared cache (`pnpm web` then `r`, or `npx expo start --clear`), and for a static build run `npx expo export -p web -c`; a plain `pnpm web:build` can reuse the old value.

The fixture modes exist so loading, stale, empty and error states can be provoked without a backend.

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
- `features/wallet/`: the native/web wallet seam, unmounted by the screens; its invariants are in `AGENTS.md`.
- `constants/theme.ts`: palette and typography.

## Template provenance

Based on `mobile/expo-kit-minimal` from [solana-mobile/templates PR #63](https://github.com/solana-mobile/templates/pull/63), commit `055ea55002e3f13f17a0c2fd2115c02cf322e469`, including its native/web wallet seam and polyfills.
