# Stonklana

**Wall Street. Meet meme street.** Stonklana shows which stocks pull memecoins
into their orbit on Solana: a live board of stocks ranked by paired-memecoin
activity, one detail page per stock with its paired memes, and a directory of
tokenized stocks trading on Solana — with optional in-app swaps via Jupiter.

- Landing page: https://stonklana.com
- Web app: https://app.stonklana.com
- Status snapshot: [`STATUS.md`](STATUS.md) · App deep-dive: [`app/README.md`](app/README.md) · Proxy deep-dive: [`proxy/README.md`](proxy/README.md)

![Home board — most meme action](docs/hackathon/screenshots/01-home-board.png)
![Stock detail with paired memes and a CoinGecko link](docs/hackathon/screenshots/02-stock-detail.png)
![Tokenized stocks on Solana](docs/hackathon/screenshots/03-tokenized-stocks.png)
![Jupiter swap quote for a tokenized stock](docs/hackathon/screenshots/04-swap-quote.png)

_Screenshots: release APK on a Solana Seeker, 2026-12-11 (`specs/evidence/release-apk-qa-2026-12-11/`). Numbers are from the CoinGecko Demo-budget preview, so coverage is partial and labelled as such in-app._

## What it does

- **Meme pairs board (`/`)** — stocks ranked by their paired memecoins' 24h
  volume, with 7-day paired activity and coverage notes. Browsing needs no wallet.
- **Stock detail (`/stonks/<slug>`)** — a stock's paired memes on their main
  Solana pools (market cap, volume, liquidity), its tokenized wrapper, and
  premium/discount vs the underlying where a licensed feed exists.
- **Tokenized stocks (`/stocks`)** — every mapped wrapper (xStocks, Ondo,
  PreStocks) with all-chain market cap and Solana volume.
- **Swaps (optional)** — buy/sell a paired coin or wrapper with SOL/USDC via
  Jupiter Swap V2. The app independently verifies the transaction (single
  signer, v0, expected programs/accounts, no tips or stray instructions)
  before asking the wallet to sign; the proxy holds the Jupiter key.
- **Watchlists & opt-in push recaps** — star stocks for a weekly Android
  push recap (Expo over FCM, off by default, at most daily). Personalized
  recaps can require human approval before sending.
- **Weekly recaps & image generator** — a coverage-checked weekly "damage
  report" archive (reviewed static pages, social drafts) and a local meme-card
  generator that exports a shareable PNG. Both are flag-gated in the proxy.

## How CoinGecko API is used

The app **never calls CoinGecko directly and never sees a CoinGecko key**. A
small Node 24 service in [`proxy/`](proxy/README.md) holds the key server-side,
polls CoinGecko on a schedule, and publishes derived JSON snapshots
(`/v1/tokenized-stocks`, `/v1/stonks`, `/v1/stonks/{slug}`) that the app,
landing page and web app read. Raw upstream responses are never passed
through — only fields the proxy derives (`proxy/src/publish.ts`,
`proxy/src/upstream/coingecko.ts`).

Concretely, CoinGecko provides:

- **`/coins/markets`** — price, 24h change and all-chain market cap for the
  tokenized-stock wrappers (the Tokenized Stocks snapshot).
- **Category markets** (`meme-token`, `solana-meme-coins`, cached 24 h) — to
  classify memecoin candidates found in wrapper pools during pairing
  discovery; a CoinGecko-listed candidate outside those categories is treated
  as a non-meme and disclosed in coverage notes.
- **Coin IDs and outbound links** — a `coingeckoUrl` is only emitted when the
  mint map names the id **and** CoinGecko returned it **and** GeckoTerminal
  agrees (`proxy/src/links.ts`). That powers the "View stock on CoinGecko"
  button and the in-app attribution ("Data provided by CoinGecko").

Guardrails: a CoinGecko row older than `MAX_QUOTE_AGE_MS` publishes nulls
rather than stale numbers, and price is withheld when CoinGecko and
GeckoTerminal disagree by more than `PRICE_DIVERGENCE_MAX` (default 5%) —
split/scaled-token artefacts are a known failure mode. Token volume and pool
data come from GeckoTerminal (and DexScreener as a fallback source), keyed
`/onchain` endpoints when a key is set. Request cadence is budgeted per
CoinGecko plan: ready-made profiles live in `deploy/budget-demo|basic|analyst.env`,
and the demo profile is what the preview runs on.

## How Solana Mobile is used

Stonklana is built on Solana Mobile's Expo template
(`mobile/expo-kit-minimal`, templates PR #63 — see provenance in
[`app/README.md`](app/README.md)) and targets the **Seeker** first:

- **Mobile Wallet Adapter on Android** via `@wallet-ui/react-native-kit`:
  `MobileWalletProvider` with app identity `{ name: "Stonklana", uri: "https://stonklana.com", icon }`
  (`app/constants/app-config.ts`). The landing page serves
  `/.well-known/assetlinks.json` naming `com.stonklana.app` and the release
  key's SHA-256 fingerprint, so wallets can cryptographically verify the
  app identity — this fixed Phantom's "app could be malicious" /
  re-authorization failures seen in early device QA.
- **One wallet seam, two platforms** (`app/features/wallet/`): feature code
  calls `useWallet()` and never imports MWA or wallet-standard directly.
  Android uses MWA `transact` / `authorize` / `signTransactions` (with a
  fresh-authorization retry when Phantom rejects a stored auth token);
  web uses wallet-standard browser wallets (`@wallet-ui/react` +
  `@solana/react`, one registry per bundle). Mainnet cluster is declared via
  `@wallet-ui/core` (`createSolanaMainnet`).
- **Wallets are for swaps only.** Browsing, watchlists and recaps need no
  wallet. For a swap the wallet is asked to *sign* a Jupiter v0 transaction
  the app has already verified; submission/confirmation is tracked by
  signature so a timeout is never mistaken for failure.
- **Seeker-first builds:** release APKs are arm64-v8a only, signed with the
  release key, and shrunk with R8. Device QA evidence (including Phantom
  connect/sign flows) is kept under `specs/evidence/`. A Solana dApp Store
  submission is prepared for but not yet filed.

## What was built from 1 Dec onwards

Stonklana existed as research and an MVP before December (see `research/` and
`docs/superpowers/specs/`). Everything below landed **8–15 Dec 2026** (32
commits on this branch; nothing was committed 1–7 Dec) and took it from a
local demo to a deployed preview:

- **8 Dec** — CI fixed to install app deps for the proxy job; research spike
  on licensed US stock-price feeds (preview ships with `UNDERLYING_FEED=none`).
- **10–11 Dec — deployment & hardening:** VPS deployment (Caddy behind
  Cloudflare, systemd, ufw) with per-plan CoinGecko budget profiles; proxy
  hardened to relay only Jupiter swap transactions, referral fees locked to
  our account, rate limits keyed on the last `X-Forwarded-For` entry;
  Phantom signing fixed on device, stale-data flagging, network-cost
  disclosure; website + web app on Cloudflare Pages, release signing and the
  `assetlinks.json` app-ownership file; arm64 release APK for the Seeker;
  landing page on stonklana.com with the web app moving to
  app.stonklana.com; APK shrunk 56 MB → 35.5 MB; opt-in stonk recap pushes
  (Expo over FCM, off by default, at most daily).
- **12 Dec — community features:** coverage-checked weekly Solana recaps
  with private drafts and a reviewed static archive; flag-gated board card
  and local image generator with manual sharing; launch/legal copy;
  persistent watchlists with weekly push recaps; swap intent/signature
  verification and secured push registrations; share-cancellation handling.
- **13 Dec — polish & safety:** quick-crypto dropped, R8 shrinking enabled;
  generator/community flags on in production; Reddit direct share with
  chooser fallback; X share straight to the composer; pre-launch UX audit
  fixes; copy explaining "Meme pairs" vs "Tokenized stocks" and the
  premium/discount column.
- **14–15 Dec — launch surface & hardening:** landing page relaunched with
  social links, the weekly meme and featured stories; app copy aligned with
  it; optional **human-approval queue for personalized push recaps** (nothing
  personalized sends without a person approving the exact text); self-hosted
  signed OTA updates (Expo Updates + AWS KMS); and proxy security hardening
  (per-window rate-limit eviction, a global swap-call cap, credentialed push
  unsubscribe, and no CORS grants on push routes).

## Setup

Prerequisites: **Node 24** (proxy `engines`), **pnpm** (the proxy pins
`pnpm@10.17.1` via `packageManager` — `corepack enable` handles it), and for
native Android an **Android SDK + device/emulator** (a Solana Seeker works).
A CoinGecko key is optional (keyless works, slowly); a Jupiter key is
optional (keyless swap quotes are rate-limited). No wallet is needed to browse.

```sh
git clone https://github.com/sloppyist/stonklana.git   # private repo
cd stonklana

# 1. Environment — placeholders only, no real keys:
cp app/.env.example app/.env
cp proxy/.env.example proxy/.env
# Edit proxy/.env if you have keys: COINGECKO_API_KEY, COINGECKO_KEY_TIER=demo|pro,
# JUPITER_API_KEY, SOLANA_RPC_URL. Load it for the server process with:
#   set -a; . ./proxy/.env; set +a

# 2. Proxy (data + swap API) — terminal 1:
cd proxy
pnpm install --frozen-lockfile
pnpm dev                       # http://127.0.0.1:8787 — first snapshot takes minutes keyless
curl localhost:8787/healthz    # → ok once serving
cd ..

# 3. App (web is the fastest look) — terminal 2:
cd app
pnpm install --frozen-lockfile
pnpm web                       # Expo web dev server
# Android instead: pnpm android (needs SDK + device; on a physical phone use your
# LAN address or `adb reverse tcp:8787 tcp:8787` — phone "localhost" is the phone)
```

Notes:

- Fastest no-proxy demo: leave `EXPO_PUBLIC_SNAPSHOT_BASE_URL` unset and set
  `EXPO_PUBLIC_SNAPSHOT_FIXTURE_MODE=ok|fail|empty|stale` in `app/.env` —
  bundled fixtures, demos/tests only. A build with neither shows an explicit
  "No snapshot source configured" error; it never silently falls back to sample data.
- `EXPO_PUBLIC_*` values are inlined at bundle time: after changing them,
  restart Expo with a cleared cache (`npx expo start --clear`).
- Keyless pairing scans must be limited or the first Stonks snapshot takes
  hours: start the proxy with `PAIRING_WRAPPER_LIMIT=4` (see `proxy/README.md`).
- Push recaps on Android additionally need `EXPO_PUBLIC_EAS_PROJECT_ID` in
  `app/.env` and a `google-services.json` in `app/` (Firebase; gitignored).
  Without them the app simply explains recaps are unavailable.

### Environment variables

Two example files, both placeholder-only:

| File | Used by | Highlights |
|---|---|---|
| [`app/.env.example`](app/.env.example) | Expo app | `EXPO_PUBLIC_SNAPSHOT_BASE_URL` (proxy origin, required for real builds), `EXPO_PUBLIC_SWAP_BASE_URL`, `EXPO_PUBLIC_SWAP_FEE_MODE`, `EXPO_PUBLIC_EAS_PROJECT_ID` |
| [`proxy/.env.example`](proxy/.env.example) | Node proxy | `COINGECKO_API_KEY`, `COINGECKO_KEY_TIER`, `DATA_SOURCES`, `JUPITER_API_KEY`, `SOLANA_RPC_URL`, `UNDERLYING_FEED=none`, `PUSH_RECAPS_ENABLED`, `IMAGE_GENERATOR_ENABLED`, `COMMUNITY_ENABLED` |

The complete proxy variable table (cadence, pairing, swap rate-limit and push
knobs, with defaults) is in [`proxy/README.md`](proxy/README.md#environment).

### Checks

```sh
cd app && pnpm test && pnpm exec tsc --noEmit   # full gate: pnpm ci (adds lint, format, android prebuild, web export)
cd proxy && pnpm typecheck && pnpm test
```

## Repository layout

- `app/` — Expo / React Native app (Android via MWA, web via wallet-standard).
- `proxy/` — Node 24 TypeScript service: CoinGecko/GeckoTerminal/DexScreener
  clients, snapshot jobs, Jupiter swap relay, push-recap job and review CLI.
- `site/` — static landing page (Cloudflare Pages), including
  `.well-known/assetlinks.json`.
- `deploy/` — deploy scripts, CoinGecko budget profiles, release-env guardrails.
- `specs/evidence/` — device-QA evidence (Seeker screenshots/reports).
- `research/`, `docs/superpowers/specs/` — spikes and design specs behind the build.

## Status & limitations (preview)

- Deployed preview: landing page, web app and API are live; the Android app
  is a signed release APK for testing, **not yet in any store** (dApp Store
  submission pending).
- No licensed underlying-equity feed yet: `UNDERLYING_FEED=none`, so
  premium/discount reads "Unavailable" rather than showing unlicensed data.
- CoinGecko runs on the **Demo budget** for the preview — partial coverage,
  hourly-ish snapshots, always labelled in-app.
- Terms of Use / Privacy Policy drafts exist (`docs/legal/`) but are not yet
  published; required before a public release.
- Not financial advice. Tokenized stocks and memecoins are volatile; nothing
  here is a recommendation.
