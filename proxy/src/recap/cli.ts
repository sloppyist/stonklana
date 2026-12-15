import { existsSync } from 'node:fs'
import { loadConfig } from '../config.ts'
import { MembershipStore } from '../jobs/pairing.ts'
import { loadMintMap } from '../mint-map.ts'
import { createGeckoTerminalClient } from '../upstream/geckoterminal.ts'
import { createHttpClient } from '../upstream/http.ts'
import { run } from './command.ts'
import { collectStocks, overall } from './overall.ts'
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
  const memes = await buildRecap(
    id,
    now,
    membership.get(),
    new Map(map.stocks.map((s) => [s.slug, s.ticker])),
    market,
    2 * config.pairing.membershipIntervalMs,
  )
  return overall(memes, map, `data/recaps/stocks/${id}`)
}
try {
  const args = process.argv.slice(2)
  if (args[0] === 'stocks' && args.length === 2) {
    const cfg = loadConfig()
    if (!cfg.dataSources.includes('coingecko')) throw Error('CoinGecko disabled')
    const http = createHttpClient({
      name: 'recap-stocks',
      minIntervalMs: Math.max(15000, cfg.gtMinIntervalMs),
      baseDelayMs: 30000,
    })
    console.log(await collectStocks(args[1]!, now, await loadMintMap(cfg.mintMapPath), 'data/recaps', http))
  } else
    console.log(
      (await run(args, {
        root: 'data/recaps',
        now,
        build,
        marketMap: async () => loadMintMap(loadConfig().mintMapPath),
      })) ?? 'Done locally',
    )
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Recap failed')
  process.exitCode = 1
}
