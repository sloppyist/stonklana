export const upward = [
  13, 16, 14, 21, 19, 23, 20, 24, 17, 21, 29, 27, 31, 26, 32, 30, 36, 33, 40, 37, 44, 43, 52, 48, 57,
]
export const downward = [
  48, 46, 49, 43, 40, 44, 39, 42, 35, 39, 33, 36, 30, 31, 29, 34, 24, 28, 21, 24, 19, 22, 15, 18, 14,
]
export const sideways = [
  24, 30, 28, 32, 26, 33, 29, 35, 31, 34, 28, 36, 33, 37, 31, 38, 34, 40, 35, 38, 36, 41, 39, 44, 42,
]

export type Stock = {
  slug: string
  name: string
  ticker: string
  mark: string
  color: string
  ink: string
  volume: number | null
  marketCap: number | null
  liquidity: number | null
  pairCount: number | null
  change: number | null
  price: number | null
  memes: string[]
  trend: number[]
}

export const stocks: Stock[] = [
  {
    slug: 'spacex',
    name: 'SpaceX',
    ticker: 'SPCX',
    mark: 'X',
    color: '#E8ECE7',
    ink: '#15201C',
    volume: 16600000,
    marketCap: 140000000,
    liquidity: 8200000,
    pairCount: 24,
    change: 28.42,
    price: 152.84,
    memes: ['Space Dog', 'Mars Club', 'Astro Cat', 'Moon Crew'],
    trend: upward,
  },
  {
    slug: 'nvidia',
    name: 'NVIDIA',
    ticker: 'NVDA',
    mark: 'N',
    color: '#BDE984',
    ink: '#234715',
    volume: 12800000,
    marketCap: 98600000,
    liquidity: 6400000,
    pairCount: 18,
    change: 18.76,
    price: 183.42,
    memes: ['GPU Cat', 'CUDA Club', 'Chip Dog', 'Green Candle'],
    trend: upward,
  },
  {
    slug: 'tesla',
    name: 'Tesla',
    ticker: 'TSLA',
    mark: 'T',
    color: '#F0D6CF',
    ink: '#B54032',
    volume: 9400000,
    marketCap: 72400000,
    liquidity: 5100000,
    pairCount: 16,
    change: 12.31,
    price: 342.18,
    memes: ['Cyber Dog', 'Volt Club', 'Robot Cat', 'Amp Crew'],
    trend: sideways,
  },
  {
    slug: 'apple',
    name: 'Apple',
    ticker: 'AAPL',
    mark: 'a',
    color: '#DADDD9',
    ink: '#303830',
    volume: 4200000,
    marketCap: 38100000,
    liquidity: 2800000,
    pairCount: 11,
    change: -3.24,
    price: 237.49,
    memes: ['Apple Cat', 'Orchard Club', 'Byte Dog'],
    trend: downward,
  },
  {
    slug: 'robinhood',
    name: 'Robinhood',
    ticker: 'HOOD',
    mark: 'R',
    color: '#D1F688',
    ink: '#254826',
    volume: 3100000,
    marketCap: 29700000,
    liquidity: 1900000,
    pairCount: 9,
    change: 9.82,
    price: 108.73,
    memes: ['Hood Cat', 'Arrow Club', 'Green Dog'],
    trend: sideways,
  },
  {
    slug: 'gamestop',
    name: 'GameStop',
    ticker: 'GME',
    mark: 'G',
    color: '#EBC1C7',
    ink: '#842D38',
    volume: 2400000,
    marketCap: 18200000,
    liquidity: 1400000,
    pairCount: 7,
    change: 6.14,
    price: 24.36,
    memes: ['Game Cat', 'Pixel Club', 'Arcade Dog'],
    trend: sideways,
  },
]

export type StockToken = {
  id: string
  name: string
  symbol: string
  issuer: 'xStocks' | 'Ondo' | null
  mark: string
  color: string
  ink: string
  price: number | null
  change: number | null
  marketCap: number | null
  volume: number | null
  trend: number[]
}

export const stockTokens: StockToken[] = [
  {
    id: 'nvidia-xstocks',
    name: 'NVIDIA',
    symbol: 'NVDAx',
    issuer: 'xStocks',
    mark: 'N',
    color: '#BDE984',
    ink: '#234715',
    price: 183.42,
    change: 3.86,
    marketCap: 198400000,
    volume: 18400000,
    trend: upward,
  },
  {
    id: 'tesla-xstocks',
    name: 'Tesla',
    symbol: 'TSLAx',
    issuer: 'xStocks',
    mark: 'T',
    color: '#F0D6CF',
    ink: '#B54032',
    price: 342.18,
    change: 2.41,
    marketCap: 142600000,
    volume: 12600000,
    trend: sideways,
  },
  {
    id: 'apple-xstocks',
    name: 'Apple',
    symbol: 'AAPLx',
    issuer: 'xStocks',
    mark: 'a',
    color: '#DADDD9',
    ink: '#303830',
    price: 237.49,
    change: -0.82,
    marketCap: 112800000,
    volume: 8200000,
    trend: downward,
  },
  {
    id: 'google-ondo',
    name: 'Alphabet',
    symbol: 'GOOGLon',
    issuer: 'Ondo',
    mark: 'G',
    color: '#C5D5F1',
    ink: '#3156A0',
    price: 208.16,
    change: 1.27,
    marketCap: 96400000,
    volume: 6800000,
    trend: sideways,
  },
  {
    id: 'microsoft-xstocks',
    name: 'Microsoft',
    symbol: 'MSFTx',
    issuer: 'xStocks',
    mark: 'M',
    color: '#BFDEE6',
    ink: '#1E657A',
    price: 512.84,
    change: 0.94,
    marketCap: 81200000,
    volume: 5300000,
    trend: sideways,
  },
  {
    id: 'coinbase-ondo',
    name: 'Coinbase',
    symbol: 'COINon',
    issuer: 'Ondo',
    mark: 'C',
    color: '#C6CCF5',
    ink: '#3343B7',
    price: 308.62,
    change: 5.62,
    marketCap: 74900000,
    volume: 9600000,
    trend: upward,
  },
  {
    id: 'robinhood-xstocks',
    name: 'Robinhood',
    symbol: 'HOODx',
    issuer: 'xStocks',
    mark: 'R',
    color: '#D1F688',
    ink: '#254826',
    price: 108.73,
    change: 4.18,
    marketCap: 58700000,
    volume: 4700000,
    trend: upward,
  },
]

function scale(value: number | null, factor: number) {
  return value === null ? null : value * factor
}

export function pairedCoins(stock: Stock) {
  return stock.memes.map((name, index) => ({
    name,
    symbol: name.replaceAll(' ', '').toUpperCase(),
    mark: ['D', 'M', 'A', 'C'][index],
    color: ['#E8CB99', '#C5B7DB', '#B5CFCA', '#D2D29A'][index],
    ink: ['#573B13', '#453160', '#2A4C47', '#454820'][index],
    price: [0.02486, 0.008142, 0.00367, 0.00128][index],
    change: [42.68, 18.34, -5.21, 8.74][index],
    marketCap: scale(stock.marketCap, [0.45, 0.29, 0.17, 0.09][index]),
    volume: scale(stock.volume, [0.42, 0.31, 0.18, 0.09][index]),
    liquidity: scale(stock.liquidity, [0.4, 0.32, 0.18, 0.1][index]),
    holders: [8421, 5106, 2940, 1283][index],
    trend: index === 2 ? downward : index === 0 ? upward : sideways,
  }))
}

export type PairedCoin = ReturnType<typeof pairedCoins>[number]
