import { resolve } from 'node:path'

export type Config = {
  host: string
  port: number
  snapshotDir: string
  mintMapPath: string
  coingeckoApiKey: string | null
  coingeckoKeyTier: 'pro' | 'demo'
  cgMinIntervalMs: number
  gtMinIntervalMs: number
  tokenizedIntervalMs: number
  discoveryIntervalMs: number
  discoveryPagesPerWrapper: number
  discoveryMaxCalls: number
  /** Pairing job (spec §5.2/§5.3): the slow membership loop and the fast metric loop. */
  pairing: {
    membershipIntervalMs: number
    stonksIntervalMs: number
    minLiquidityUsd: number
    wrapperLimit: number
    discoveryPages: number
    verifyPages: number
    concurrency: number
    categoryPages: number
    ohlcvRefreshMs: number
    ohlcvMaxPerRun: number
    historySampleMs: number
  }
  cacheDir: string
  underlyingFeed: 'none' | 'yahoo'
  maxQuoteAgeMs: number
  priceDivergenceMax: number
}

function int(env: NodeJS.ProcessEnv, key: string, fallback: number): number {
  const raw = env[key]
  if (raw === undefined || raw === '') return fallback
  const n = Number(raw)
  if (!Number.isFinite(n) || n < 0) throw new Error(`${key} must be a non-negative number, got ${raw}`)
  return n
}

/**
 * Environment -> config. Keyless defaults are deliberately slow (spike D3: CoinGecko ~5 calls/min
 * per IP, GeckoTerminal worse). With COINGECKO_API_KEY the gaps shrink to the plan's rate.
 * The key is read here only and never appears in any output.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env, cwd = process.cwd()): Config {
  const key = env.COINGECKO_API_KEY?.trim() || null
  const feed = env.UNDERLYING_FEED?.trim() || 'none'
  if (feed !== 'none' && feed !== 'yahoo') throw new Error(`UNDERLYING_FEED must be "none" or "yahoo", got ${feed}`)
  const tier = env.COINGECKO_KEY_TIER?.trim() || 'pro'
  if (tier !== 'pro' && tier !== 'demo') throw new Error(`COINGECKO_KEY_TIER must be "pro" or "demo", got ${tier}`)
  return {
    // Loopback by default: nothing is publicly exposed until D4 clears it and someone sets HOST.
    host: env.HOST?.trim() || '127.0.0.1',
    port: int(env, 'PORT', 8787),
    snapshotDir: resolve(cwd, env.SNAPSHOT_DIR?.trim() || 'data/snapshots'),
    mintMapPath: resolve(cwd, env.MINT_MAP_PATH?.trim() || '../app/constants/mint-map.json'),
    coingeckoApiKey: key,
    coingeckoKeyTier: tier,
    cgMinIntervalMs: int(env, 'CG_MIN_INTERVAL_MS', key ? 250 : 12_000),
    gtMinIntervalMs: int(env, 'GT_MIN_INTERVAL_MS', key ? 250 : 15_000),
    tokenizedIntervalMs: int(env, 'TOKENIZED_INTERVAL_MS', key ? 120_000 : 600_000),
    discoveryIntervalMs: int(env, 'DISCOVERY_INTERVAL_MS', 15 * 60_000),
    discoveryPagesPerWrapper: int(env, 'DISCOVERY_PAGES', 1),
    discoveryMaxCalls: int(env, 'DISCOVERY_MAX_CALLS', key ? 120 : 12),
    cacheDir: resolve(cwd, env.SNAPSHOT_DIR?.trim() || 'data/snapshots', '..', 'cache'),
    pairing: {
      membershipIntervalMs: int(env, 'PAIRING_MEMBERSHIP_INTERVAL_MS', 30 * 60_000),
      stonksIntervalMs: int(env, 'STONKS_INTERVAL_MS', 60_000),
      minLiquidityUsd: int(env, 'PAIRING_MIN_LIQUIDITY_USD', 5_000),
      wrapperLimit: int(env, 'PAIRING_WRAPPER_LIMIT', 0),
      discoveryPages: Math.min(10, int(env, 'PAIRING_DISCOVERY_PAGES', 10)),
      verifyPages: Math.min(10, int(env, 'PAIRING_VERIFY_PAGES', 10)),
      concurrency: Math.max(1, int(env, 'PAIRING_CONCURRENCY', key ? 4 : 1)),
      categoryPages: int(env, 'PAIRING_CATEGORY_PAGES', 10),
      ohlcvRefreshMs: int(env, 'PAIRING_OHLCV_REFRESH_MS', 6 * 3_600_000),
      ohlcvMaxPerRun: int(env, 'PAIRING_OHLCV_MAX_PER_RUN', key ? 20 : 4),
      historySampleMs: int(env, 'PAIRING_HISTORY_SAMPLE_MS', 15 * 60_000),
    },
    underlyingFeed: feed,
    maxQuoteAgeMs: int(env, 'MAX_QUOTE_AGE_MS', 60 * 60_000),
    priceDivergenceMax: int(env, 'PRICE_DIVERGENCE_MAX', 0.05),
  }
}
