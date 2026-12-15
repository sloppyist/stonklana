import { loadConfig } from './config.ts'
import { MembershipStore, runMembership } from './jobs/pairing.ts'
import { defaultHistoryOptions, HistoryStore } from './jobs/pairing-history.ts'
import { runPushRecap, sendApprovedRecaps } from './jobs/push-recap.ts'
import { refreshStonks } from './jobs/stonks.ts'
import { discoverSharedPools, SharedPoolStore } from './jobs/shared-pools.ts'
import { refreshTokenizedStocks } from './jobs/tokenized-stocks.ts'
import { consoleLogger, errorMessage } from './log.ts'
import { loadMintMap, wrapperRows } from './mint-map.ts'
import { createExpoPushClient } from './expo-push.ts'
import { createOtaHandler } from './ota.ts'
import { Publisher } from './publish.ts'
import { createPushHandler } from './push.ts'
import { PushTokenStore } from './push-tokens.ts'
import { Scheduler } from './scheduler.ts'
import { createApp } from './server.ts'
import { createSwapHandler, loadSwapConfig } from './swap.ts'
import { noUnderlyingFeed, createYahooPythFeed, type UnderlyingFeed } from './underlying.ts'
import { createCoinGeckoClient } from './upstream/coingecko.ts'
import { createDexScreenerClient, createDexScreenerMarket, createMergedMarket } from './upstream/dexscreener.ts'
import { createGeckoTerminalClient } from './upstream/geckoterminal.ts'
import { createHttpClient } from './upstream/http.ts'
import { createPythClient } from './upstream/pyth.ts'
import { createYahooClient } from './upstream/yahoo.ts'

const log = consoleLogger()
const config = loadConfig()
const map = await loadMintMap(config.mintMapPath)
const rows = wrapperRows(map)

const keyConfig = { apiKey: config.coingeckoApiKey, keyTier: config.coingeckoKeyTier }
// One rate limiter per upstream host, shared by every job that talks to it.
const useCoinGecko = config.dataSources.includes('coingecko')
const useDexScreener = config.dataSources.includes('dexscreener')
const coingecko = useCoinGecko
  ? createCoinGeckoClient(createHttpClient({ name: 'coingecko', minIntervalMs: config.cgMinIntervalMs, log }), keyConfig)
  : null
const geckoTerminalOnly = useCoinGecko
  ? createGeckoTerminalClient(createHttpClient({ name: 'geckoterminal', minIntervalMs: config.gtMinIntervalMs, log }), keyConfig)
  : null
// DexScreener sits behind the same interface as GeckoTerminal: alone, or filling GeckoTerminal's gaps.
const dexscreenerClient = useDexScreener
  ? createDexScreenerClient(createHttpClient({ name: 'dexscreener', minIntervalMs: config.dsMinIntervalMs, log }))
  : null
const dsOptions = {
  aggregateMints: new Set(rows.map((r) => r.wrapper.mint)),
  searchSymbols: new Map(rows.map((r) => [r.wrapper.mint, r.wrapper.symbol] as const)),
  log,
}
const geckoTerminal =
  geckoTerminalOnly && dexscreenerClient
    ? createMergedMarket(geckoTerminalOnly, dexscreenerClient, dsOptions)
    : (geckoTerminalOnly ?? createDexScreenerMarket(dexscreenerClient as NonNullable<typeof dexscreenerClient>, dsOptions))

let underlying: UnderlyingFeed = noUnderlyingFeed
if (config.underlyingFeed === 'yahoo') {
  log.warn('underlying.private_testing_only', {
    note: 'UNDERLYING_FEED=yahoo uses Yahoo (unofficial) and Pyth Hermes; NOT licensed for public release (spike D4).',
  })
  underlying = createYahooPythFeed({
    yahoo: createYahooClient(createHttpClient({ name: 'yahoo', minIntervalMs: 500, log, headers: { 'user-agent': 'Mozilla/5.0' } })),
    pyth: createPythClient(createHttpClient({ name: 'pyth', minIntervalMs: 1_000, log })),
    log,
  })
}

const publisher = new Publisher(config.snapshotDir, log)
const pushTokens = new PushTokenStore(config.push.tokensPath)
await pushTokens.load()
const sharedPools = new SharedPoolStore(`${config.cacheDir}/shared-pools.json`)
await sharedPools.load()

const pairingConfig = {
  minLiquidityUsd: config.pairing.minLiquidityUsd,
  wrapperLimit: config.pairing.wrapperLimit,
  discoveryPages: config.pairing.discoveryPages,
  verifyPages: config.pairing.verifyPages,
  concurrency: config.pairing.concurrency,
  categoryPages: config.pairing.categoryPages,
}
const membership = new MembershipStore(`${config.cacheDir}/pairing-membership.json`)
await membership.load()
const history = new HistoryStore(`${config.cacheDir}/pairing-history.json`, {
  ...defaultHistoryOptions,
  sampleMs: config.pairing.historySampleMs,
})
await history.load(log)

const scheduler = new Scheduler(log)
scheduler.add({
  name: 'shared-pools',
  intervalMs: config.discoveryIntervalMs,
  run: async () => {
    await discoverSharedPools({
      gt: geckoTerminal,
      mints: rows.map((r) => r.wrapper.mint),
      pagesPerWrapper: config.discoveryPagesPerWrapper,
      maxCalls: config.discoveryMaxCalls,
      store: sharedPools,
      log,
    })
  },
})
scheduler.add({
  name: 'tokenized-stocks',
  intervalMs: config.tokenizedIntervalMs,
  run: () =>
    refreshTokenizedStocks({
      map,
      coingecko,
      geckoTerminal,
      dexscreener: useDexScreener,
      underlying,
      sharedPools,
      publisher,
      log,
      maxQuoteAgeMs: config.maxQuoteAgeMs,
      priceDivergenceMax: config.priceDivergenceMax,
      refreshIntervalMs: config.tokenizedIntervalMs,
    }),
})

// The slow loop (discovery + competing-pool verification) and the fast loop (pool/token refresh,
// list + detail snapshots). Each is its own scheduler job, so neither overlaps itself.
scheduler.add({
  name: 'pairing-membership',
  intervalMs: config.pairing.membershipIntervalMs,
  run: async () => {
    await runMembership({ map, gt: geckoTerminal, coingecko, store: membership, config: pairingConfig, log })
  },
})
if (!config.push.recapEnabled || !config.push.reviewPersonalized) pushTokens.clearReviews()
if (config.push.recapEnabled) {
  const delivery = {
    store: pushTokens,
    client: createExpoPushClient({ accessToken: config.push.expoAccessToken }),
    intervalMs: config.push.recapIntervalMs,
    log,
  }
  scheduler.add({
    name: 'push-recap',
    intervalMs: delivery.intervalMs,
    run: async () => {
      await runPushRecap({ ...delivery, publisher, reviewPersonalized: config.push.reviewPersonalized })
    },
  })
  if (config.push.reviewPersonalized) {
    scheduler.add({
      name: 'push-approved',
      intervalMs: 60_000,
      run: async () => {
        await sendApprovedRecaps(delivery)
      },
    })
  }
}
scheduler.add({
  name: 'stonks',
  intervalMs: config.pairing.stonksIntervalMs,
  run: () =>
    refreshStonks({
      map,
      gt: geckoTerminal,
      membership,
      history,
      publisher,
      config: pairingConfig,
      log,
      membershipIntervalMs: config.pairing.membershipIntervalMs,
      ohlcvRefreshMs: config.pairing.ohlcvRefreshMs,
      ohlcvMaxPerRun: config.pairing.ohlcvMaxPerRun,
      refreshIntervalMs: Math.max(config.pairing.stonksIntervalMs, config.tokenizedIntervalMs),
    }),
})

const swapConfig = loadSwapConfig()
const server = createApp({
  flags: config.flags,
  publisher,
  map,
  scheduler,
  swap: createSwapHandler(swapConfig, { log }),
  push: createPushHandler({ store: pushTokens, config: config.push, now: Date.now }),
  ota: config.ota.enabled ? createOtaHandler({ dir: config.ota.dir, log }) : undefined,
  log,
})
server.listen(config.port, config.host, () => {
  log.info('server.listening', {
    host: config.host,
    port: config.port,
    wrappers: rows.length,
    keyed: config.coingeckoApiKey !== null,
    dataSources: config.dataSources,
    swapKeyed: swapConfig.apiKey !== null,
    underlyingFeed: config.underlyingFeed,
    otaEnabled: config.ota.enabled,
    tokenizedIntervalMs: config.tokenizedIntervalMs,
  })
})

// Startup order: discovery first, so the first snapshot already has its shared-pool dedup, then the
// first build; the interval timers take over after that. Failures are logged by the scheduler.
void (async () => {
  try {
    await scheduler.runNow('shared-pools')
    await scheduler.runNow('tokenized-stocks')
    // Serve a list from any membership persisted by an earlier run right away; then recompute it.
    await scheduler.runNow('stonks')
    if (config.push.recapEnabled) await scheduler.runNow('push-recap')
  } catch (error) {
    log.error('startup.failed', { error: errorMessage(error) })
  }
  scheduler.start()
  // The first membership run takes minutes to tens of minutes keyless: it runs in the background
  // so the timers (and the fast loop over any persisted membership) are already live.
  // A membership persisted by an earlier run that is still within one interval is reused as is.
  const age = Date.now() - Date.parse(membership.get().computedAt ?? '')
  if (!(age < config.pairing.membershipIntervalMs) && (await scheduler.runNow('pairing-membership'))) {
    await scheduler.runNow('stonks')
    if (config.push.recapEnabled) await scheduler.runNow('push-recap')
  }
})()

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    scheduler.stop()
    server.close(() => process.exit(0))
  })
}
