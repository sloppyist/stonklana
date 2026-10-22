import { UpstreamError, type HttpClient } from './http.ts'

/** One /coins/markets row, narrowed to the fields we derive from. Nothing else is kept (D4: no raw passthrough). */
export type CoinMarket = {
  id: string
  name: string | null
  /** https URL, or null. */
  image: string | null
  /** Present on some CoinGecko payloads; when it is, it is the page slug CoinGecko itself reports. */
  webSlug: string | null
  currentPrice: number | null
  marketCap: number | null
  change24h: number | null
  /** ISO 8601, or null when CoinGecko reports none. */
  lastUpdated: string | null
  sparkline7d: number[]
}

export const COINGECKO_PUBLIC_BASE = 'https://api.coingecko.com/api/v3'
export const COINGECKO_PRO_BASE = 'https://pro-api.coingecko.com/api/v3'

export type CoinGeckoConfig = {
  /** Present => paid/demo API with the key header. Never logged, never serialised into output. */
  apiKey: string | null
  /** `pro` (default, pro-api host + x-cg-pro-api-key) or `demo` (public host + x-cg-demo-api-key). */
  keyTier?: 'pro' | 'demo'
  baseUrl?: string
}

/** Base URL and auth headers for CoinGecko (also used for the keyed /onchain endpoints). */
export function coingeckoEndpoint(config: CoinGeckoConfig): { baseUrl: string; headers: Record<string, string> } {
  if (!config.apiKey) return { baseUrl: config.baseUrl ?? COINGECKO_PUBLIC_BASE, headers: {} }
  const tier = config.keyTier ?? 'pro'
  return {
    baseUrl: config.baseUrl ?? (tier === 'pro' ? COINGECKO_PRO_BASE : COINGECKO_PUBLIC_BASE),
    headers: { [tier === 'pro' ? 'x-cg-pro-api-key' : 'x-cg-demo-api-key']: config.apiKey },
  }
}

const finite = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const httpsUrl = (v: unknown): string | null => {
  if (typeof v !== 'string') return null
  try {
    return new URL(v).protocol === 'https:' ? v : null
  } catch {
    return null
  }
}
const isoOrNull = (v: unknown): string | null => {
  if (typeof v !== 'string') return null
  const t = Date.parse(v)
  return Number.isNaN(t) ? null : new Date(t).toISOString()
}

export function parseCoinMarkets(raw: unknown, url = 'coins/markets'): CoinMarket[] {
  if (!Array.isArray(raw)) throw new UpstreamError('coingecko: /coins/markets did not return an array', 200, url)
  const rows: CoinMarket[] = []
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue
    const r = item as Record<string, unknown>
    if (typeof r.id !== 'string' || !r.id) continue
    const spark = (r.sparkline_in_7d as { price?: unknown } | null | undefined)?.price
    rows.push({
      id: r.id,
      name: typeof r.name === 'string' ? r.name : null,
      image: httpsUrl(r.image),
      webSlug: typeof r.web_slug === 'string' && r.web_slug ? r.web_slug : null,
      currentPrice: finite(r.current_price),
      marketCap: finite(r.market_cap),
      change24h: finite(r.price_change_percentage_24h),
      lastUpdated: isoOrNull(r.last_updated),
      sparkline7d: Array.isArray(spark) ? spark.filter((x): x is number => finite(x) !== null) : [],
    })
  }
  return rows
}

export type CoinGeckoClient = {
  /** One request per <=250 ids. Ids are sent as query parameters (URL-encoded), never as path text. */
  coinsMarkets(ids: string[]): Promise<CoinMarket[]>
  /** One page (250 rows, biggest market cap first) of a CoinGecko category. Rows are narrowed like `coinsMarkets`. */
  categoryMarkets(category: string, page: number): Promise<CoinMarket[]>
}

export function createCoinGeckoClient(http: HttpClient, config: CoinGeckoConfig): CoinGeckoClient {
  const { baseUrl, headers } = coingeckoEndpoint(config)
  return {
    async coinsMarkets(ids) {
      const out: CoinMarket[] = []
      for (let i = 0; i < ids.length; i += 250) {
        const query = new URLSearchParams({
          vs_currency: 'usd',
          ids: ids.slice(i, i + 250).join(','),
          sparkline: 'true',
          price_change_percentage: '24h',
          per_page: '250',
          page: '1',
        })
        const url = `${baseUrl}/coins/markets?${query}`
        out.push(...parseCoinMarkets(await http.getJson(url, { headers }), url))
      }
      return out
    },
    async categoryMarkets(category, page) {
      const query = new URLSearchParams({
        vs_currency: 'usd',
        category,
        order: 'market_cap_desc',
        per_page: '250',
        page: String(page),
      })
      const url = `${baseUrl}/coins/markets?${query}`
      return parseCoinMarkets(await http.getJson(url, { headers }), url)
    },
  }
}
