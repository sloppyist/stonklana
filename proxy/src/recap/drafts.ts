import type { WeeklyRecapPayload } from '../contract.ts'

export const title = 'The Stonk Week on Solana'
export const attribution = 'Powered by CoinGecko'
export const disclaimer = 'Not financial advice'
export const url = 'https://www.coingecko.com/en/api'
export const dates = (p: WeeklyRecapPayload) => `${p.start.slice(0, 10)} to ${p.end.slice(0, 10)} UTC`
export const usd = (n: number | null) =>
  n === null
    ? 'Unavailable'
    : n.toLocaleString('en-US', {
        style: 'currency',
        currency: 'USD',
        maximumSignificantDigits: 6,
      })
export function mover(m: WeeklyRecapPayload['gain']) {
  if (!m || m.percent === null) return 'None'
  return `${m.coin} / ${m.stock} ${m.percent > 0 ? '+' : ''}${Number(m.percent.toPrecision(4))}%`
}

export function checkCopy(text: string) {
  if (
    /\b(buy|sell|hold|invest|short|long|price[ -]?targets?|target price|guaranteed|recommend|to the moon|will (hit|reach))\b/i.test(
      text,
    )
  ) {
    throw new Error('Review investment language')
  }
}

export function drafts(p: WeeklyRecapPayload) {
  const { leader, quietest } = p
  const summary =
    leader && quietest
      ? `${leader.stock} led with ${usd(leader.volumeUsd)} in paired-meme volume across ${leader.coins} ${leader.coins === 1 ? 'coin' : 'coins'}.` +
        (p.board.length > 1 ? ` ${quietest.stock} was quietest at ${usd(quietest.volumeUsd)}.` : '')
      : 'Incomplete data. Weekly rankings are unavailable.'
  const moves = p.partial
    ? 'Price rankings unavailable.'
    : `Biggest gain · ${mover(p.gain)}\nBiggest drop · ${mover(p.drop)}`
  const heading = `${title} · ${p.id} · ${dates(p)}`
  const credit = `${attribution} · ${disclaimer}`
  const link = `https://stonklana.com/week/${p.id}`
  const posts = [
    `1/3 ${heading}\n${summary}`,
    `2/3 ${moves}\n${p.population}`,
    `3/3 ${link}\nData provided by CoinGecko ${url}\n${credit}`,
  ]
  if (posts.some((post) => post.length > 280)) throw new Error('Review X post length')
  const files = {
    'page.txt': `${summary}\n\n${heading}\n${p.population}\n${credit}`,
    'reddit.md': `# ${heading}\n\n${summary}\n\n${moves.replace('\n', '  \n')}\n\n${p.population}\n\n[Full recap](${link}) · [Data provided by CoinGecko](${url}) · ${credit}`,
    'x.txt': posts.join('\n\n'),
  }
  for (const text of Object.values(files)) checkCopy(text)
  return files
}
