/**
 * Placeholder for the pairing job (ticket "Proxy: the pairing job and the Stonks snapshots").
 *
 * Plug-in points, all already wired:
 *  - publish `Envelope<StonksPayload>` with `publisher.publish('stonks', built)` and each detail
 *    payload with `publisher.publish(`stonks/${stock.slug}`, built)`; `server.ts` already serves
 *    `/v1/stonks` and `/v1/stonks/{slug}` from those names (404 for slugs not in the mint map,
 *    503 "not built yet" until the file exists).
 *  - register the job in `main.ts` with `scheduler.add({ name, intervalMs, run })`: the scheduler
 *    provides the in-flight guard.
 *  - upstream: reuse `createGeckoTerminalClient` (add pool-list / OHLCV methods in
 *    `upstream/geckoterminal.ts`) and `createHttpClient`'s shared rate limiter.
 *  - follow the `refresh.ok` / `refresh.empty` / `refresh.failed` log vocabulary and the rule that
 *    a throwing build never calls `publish`.
 */
export const STONKS_SNAPSHOT = 'stonks'
export {}
