import { loadConfig } from './config.ts'
import { discoverSharedPools, SharedPoolStore } from './jobs/shared-pools.ts'
import { refreshTokenizedStocks } from './jobs/tokenized-stocks.ts'
import { consoleLogger, errorMessage } from './log.ts'
import { loadMintMap, wrapperRows } from './mint-map.ts'
import { Publisher } from './publish.ts'
import { Scheduler } from './scheduler.ts'
import { createApp } from './server.ts'
import { noUnderlyingFeed, createYahooPythFeed, type UnderlyingFeed } from './underlying.ts'
import { createCoinGeckoClient } from './upstream/coingecko.ts'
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
const coingecko = createCoinGeckoClient(createHttpClient({ name: 'coingecko', minIntervalMs: config.cgMinIntervalMs, log }), keyConfig)
const geckoTerminal = createGeckoTerminalClient(
  createHttpClient({ name: 'geckoterminal', minIntervalMs: config.gtMinIntervalMs, log }),
  keyConfig,
)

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
const sharedPools = new SharedPoolStore(`${config.snapshotDir}/../cache/shared-pools.json`)
await sharedPools.load()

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
      underlying,
      sharedPools,
      publisher,
      log,
      maxQuoteAgeMs: config.maxQuoteAgeMs,
      priceDivergenceMax: config.priceDivergenceMax,
    }),
})

const server = createApp({ publisher, map, scheduler, log })
server.listen(config.port, config.host, () => {
  log.info('server.listening', {
    host: config.host,
    port: config.port,
    wrappers: rows.length,
    keyed: config.coingeckoApiKey !== null,
    underlyingFeed: config.underlyingFeed,
    tokenizedIntervalMs: config.tokenizedIntervalMs,
  })
})

// Startup order: discovery first, so the first snapshot already has its shared-pool dedup, then the
// first build; the interval timers take over after that. Failures are logged by the scheduler.
void (async () => {
  try {
    await scheduler.runNow('shared-pools')
    await scheduler.runNow('tokenized-stocks')
  } catch (error) {
    log.error('startup.failed', { error: errorMessage(error) })
  }
  scheduler.start()
})()

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    scheduler.stop()
    server.close(() => process.exit(0))
  })
}
