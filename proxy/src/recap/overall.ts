import type { HttpClient } from '../upstream/http.ts'
import { weekWindow } from '../../shared/week.ts'
import { mkdir, writeFile, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { WeeklyRecapPayload } from '../contract.ts'
import type { MintMap } from '../mint-map.ts'
import { parseOhlcv } from '../upstream/geckoterminal.ts'
import { summarize, weeklyRecap } from './data.ts'

async function saved(dir: string, name: string, url: string, http?: HttpClient) {
  const text = await readFile(join(dir, name + '.json'), 'utf8').catch((error) => {
    if (error.code === 'ENOENT') return null
    throw error
  })
  if (!text) {
    if (!http) return null
    const raw = await http.getJson(url)
    await writeFile(join(dir, name + '.json'), JSON.stringify({ url, raw }), { flag: 'wx', mode: 0o600 })
    return raw
  }
  const file = JSON.parse(text)
  if (file.url !== url) throw Error('Unexpected market request for ' + name)
  return file.raw
}

// One vote per mapped name. Use the first wrapper in map order with a complete
// base-side sample. Never sum across venues or assume historical pool leadership.
async function loadSamples(start: number, map: MintMap, dir: string, http?: HttpClient) {
  const mints = map.stocks.flatMap((s) => s.wrappers.map((w) => w.mint))
  const pools = new Map<string, { pool: string; quote: string }>()
  for (let i = 0; i < mints.length; i += 20) {
    const batch = mints.slice(i, i + 20)
    const raw = await saved(dir, 'batch' + i, 'https://api.dexscreener.com/tokens/v1/solana/' + batch.join(','), http)
    for (const pair of raw ?? []) {
      const mint = pair.baseToken.address
      if (pair.chainId !== 'solana' || !batch.includes(mint)) continue
      if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(pair.pairAddress) || pools.has(mint))
        throw Error('Ambiguous stock pool')
      pools.set(mint, { pool: pair.pairAddress, quote: pair.quoteToken.address })
    }
  }
  const event = await readFile(join(dir, 'event.json'), 'utf8')
    .then((s) => Date.parse(JSON.parse(s).at) / 1000)
    .catch((error) => {
      if (error.code === 'ENOENT') return null
      throw error
    })
  if (
    event !== null &&
    (!Number.isInteger(event) || event % 3600 !== 0 || event < start || event >= start + 168 * 3600)
  )
    throw Error('Invalid event hour')
  const market: NonNullable<WeeklyRecapPayload['market']> = []
  for (const stock of map.stocks) {
    let sample = null
    for (const w of stock.wrappers) {
      const pair = pools.get(w.mint)
      if (!pair) continue
      const { pool, quote } = pair
      const url = `https://api.geckoterminal.com/api/v2/networks/solana/pools/${pool}/ohlcv/hour?aggregate=1&limit=193&currency=usd&token=base&include_empty_intervals=true&before_timestamp=${start + 192 * 3600}`
      let raw = await saved(dir, pool, url, http)
      // The two feeds can disagree about side order. Only retry a verified
      // reversal, then require the requested token to be the priced asset.
      if (raw && raw.meta.base.address === quote && raw.meta.quote.address === w.mint) {
        raw = await saved(dir, pool + '-quote', url.replace('token=base', 'token=quote'), http)
      }
      if (!raw) continue
      if (raw.meta.base.address !== w.mint || raw.meta.quote.address !== quote)
        throw Error('Stock pool token mismatch: ' + w.symbol)
      const candles = parseOhlcv(raw)
      if (candles.length !== raw.data.attributes.ohlcv_list.length) throw Error('Malformed stock candle')
      const { volume, percent, issue } = summarize(candles, start)
      if (issue || volume === null || percent === null) continue
      const bar = candles.find((c) => c.ts === event)
      const selected =
        bar?.open && bar.close
          ? {
              event: {
                at: new Date(bar.ts * 1000).toISOString(),
                percent: (bar.close / bar.open - 1) * 100,
                volumeUsd: bar.volumeUsd,
              },
            }
          : {}
      sample = { symbol: w.symbol, mint: w.mint, pool, percent, volumeUsd: volume, ...selected }
      break
    }
    market.push({ ticker: stock.ticker, name: stock.name, sample })
  }
  return market
}
export async function collectStocks(id: string, now: Date, map: MintMap, root: string, http: HttpClient) {
  const w = weekWindow(id)
  if (now.getTime() <= Date.parse(w.end)) throw Error('Stock collection requires a completed week')
  const dir = join(root, 'stocks', id)
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const market = await loadSamples(Date.parse(w.start) / 1000, map, dir, http)
  return { dir, measured: market.filter((m) => m.sample).length, names: market.length }
}
export async function overall(p: WeeklyRecapPayload, map: MintMap, dir: string) {
  const market = await loadSamples(Date.parse(p.start) / 1000, map, dir)
  const issues = [...p.issues]
  const missing = market.filter((r) => !r.sample).map((r) => r.ticker)
  if (missing.length) issues.push('No complete tokenized pool sample for ' + missing.join(', '))
  const gaps = issues.length ? { partial: true, leader: null, quietest: null, gain: null, drop: null } : {}
  return weeklyRecap.parse({ ...p, market, issues, ...gaps })
}
