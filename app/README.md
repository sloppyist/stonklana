# Stonklana — visual prototype

A mobile-first Expo / React Native design with a web preview. All prices, trends, listings, and pairings are sample data. There are no API calls, wallet prompts, trades, or live external asset links.

## Preview

From this directory:

```sh
pnpm install --frozen-lockfile
pnpm web
```

- `/`: stocks ranked by paired-memecoin activity.
- `/stonks/spacex`: a stock's main-liquidity pairing view; other sample stocks have equivalent routes.
- `/stocks`: tokenized stocks on Solana.

Navigation, sample search, sorting, issuer filters, and handoff dialogs work locally. Asset taps preview a future CoinGecko handoff without opening an external asset page.

## Checks

```sh
pnpm exec tsc --noEmit
pnpm lint:check
pnpm format:check
pnpm test
pnpm web:build
```

`pnpm android` requires a configured Android SDK and device/emulator. The web preview's phone layout is not a substitute for an Android runtime check.

## Template provenance

Based on `mobile/expo-kit-minimal` from [solana-mobile/templates PR #63](https://github.com/solana-mobile/templates/pull/63), commit `055ea55002e3f13f17a0c2fd2115c02cf322e469`, including its native/web wallet seam and polyfills. The wallet seam remains unchanged and unmounted in this design preview. Its integration invariants are in `AGENTS.md`.

`features/market/` contains the visual screens and sample fixtures. `constants/theme.ts` holds the palette and typography. The static export includes a page for each sample stock.

The screen structure is inspired by CoinGecko's Stonks and Stocks pages; the preview does not consume CoinGecko data.
