# Mint map

`mint-map.json` is the versioned, verified definition of what Stonklana supports: each stock, its
display ticker and every Solana wrapper mint. It seeds the proxy's universe and generates the web
build's per-stock pages. `mint-map.ts` is the typed accessor.

## Read this before editing: the redeploy coupling

`/stonks/[slug]` pages are generated **at web build time** from this file
(`features/snapshot/static-slugs.ts`, used by `generateStaticParams`). A stock that the proxy
serves but the last web build did not export is a **404 on the web**.

**Adding or removing a stock requires a web rebuild and redeploy**, not only a proxy change.
Ship the map change to both together.

## Rules

- `slug` is stable, lowercase and url-safe. Never rename one: it is the public URL.
- Several wrappers of one stock (xStocks, Ondo, PreStocks, ...) are separate entries in its `wrappers`.
- `equitySymbol` is the underlying's listing symbol for an equity reference feed, or `null` for
  pre-IPO / unlisted underlyings.
- Verification beats coverage. Add a mint only when it traces to at least two independent sources,
  and record them in `verifiedBy`: the issuer listing on CoinGecko
  (`GET /api/v3/rwas/issuers/<issuer>?tokens=true`, `tokens[].platforms.solana`), the issuer's own
  site, and Solana RPC `getAccountInfo` confirming the account is a mint.
- `mint-map.test.ts` enforces unique slugs and mints, base58 format, at least one wrapper per stock,
  non-empty issuers and at least two `verifiedBy` sources.
