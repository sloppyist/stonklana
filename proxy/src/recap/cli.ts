import { existsSync } from 'node:fs'
import { loadConfig } from '../config.ts'
import { MembershipStore } from '../jobs/pairing.ts'
import { loadMintMap } from '../mint-map.ts'
import { createGeckoTerminalClient } from '../upstream/geckoterminal.ts'
import { createHttpClient } from '../upstream/http.ts'
import { run } from './command.ts'
import { buildRecap } from './data.ts'

if (existsSync('.env')) process.loadEnvFile()
const now = new Date()
async function build(id: string) {
  const config = loadConfig()
  const membership = new MembershipStore(`${config.cacheDir}/pairing-membership.json`)
  await membership.load()
  const map = await loadMintMap(config.mintMapPath)
  const market = config.dataSources.includes('coingecko')
    ? createGeckoTerminalClient(createHttpClient({ name: 'recap', minIntervalMs: config.gtMinIntervalMs }), {
        apiKey: config.coingeckoApiKey,
        keyTier: config.coingeckoKeyTier,
      })
    : null
  return buildRecap(
    id,
    now,
    membership.get(),
    new Map(map.stocks.map((s) => [s.slug, s.ticker])),
    market,
    2 * config.pairing.membershipIntervalMs,
  )
}
try {
  console.log((await run(process.argv.slice(2), { root: 'data/recaps', now, build })) ?? 'Done locally')
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Recap failed')
  process.exitCode = 1
}
