import type { Story } from './editorial.ts'
import type { WeeklyRecapPayload } from '../contract.ts'

export const compactAddress = (address: string) => address.slice(0, 5) + '…' + address.slice(-5)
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
        ...(n > 0 && n < 0.01 ? { maximumSignificantDigits: 4 } : {}),
      })
// GeckoTerminal can return HTML-encoded ampersands even in JSON token symbols.
export const symbol = (value: string) => value.replaceAll('&amp;', '&')
export function mover(m: WeeklyRecapPayload['gain']) {
  if (!m || m.percent === null) return 'None'
  return `${symbol(m.coin)} / ${m.stock} ${m.percent > 0 ? '+' : ''}${Number(m.percent.toPrecision(4))}%`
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

export function breadth(p: WeeklyRecapPayload) {
  const samples = p.market?.flatMap((r) => (r.sample ? [r.sample] : [])) ?? []
  const up = samples.filter((r) => r.percent > 0).length
  const down = samples.filter((r) => r.percent < 0).length
  const all = p.market?.length ?? 0
  return { samples, up, down, all, flat: samples.length - up - down }
}
export function marketLine(p: WeeklyRecapPayload) {
  const { samples, up, down, all, flat } = breadth(p)
  return p.market
    ? `Solana tokenized market · ${samples.length} of ${all} names measured · ${up} up, ${down} down, ${flat} flat.`
    : ''
}
export function scope(p: WeeklyRecapPayload) {
  const scan = p.scan
  if (!p.membershipAt) return 'No current pair list available.'
  if (!scan) return p.population
  const capped = scan.truncated ? ` (${scan.truncated} reached the page limit)` : ''
  if (p.market)
    return `Meme discovery scanned ${scan.scanned} of ${scan.eligible} eligible wrappers${capped}. One main pool per tracked meme.`
  return `${p.population} Scanned ${scan.scanned} of ${scan.eligible} eligible wrappers${capped}.`
}

export function measured(p: WeeklyRecapPayload) {
  return p.moves
    .filter((m) => m.percent !== null && m.volumeUsd !== null)
    .sort((a, b) => a.stock.localeCompare(b.stock) || a.coin.localeCompare(b.coin))
}

export function drafts(p: WeeklyRecapPayload, story?: Story) {
  const { leader, quietest } = p
  const memeSummary =
    leader && quietest
      ? `${leader.stock} led with ${usd(leader.volumeUsd)} in paired-meme volume across ${leader.coins} ${leader.coins === 1 ? 'coin' : 'coins'}.` +
        (p.board.length > 1 ? ` ${quietest.stock} was quietest at ${usd(quietest.volumeUsd)}.` : '')
      : 'Incomplete data. Weekly rankings are unavailable.'
  const summary = [marketLine(p), memeSummary].filter(Boolean).join(' ')
  const complete = measured(p)
  const coverage = p.moves.length
    ? `${complete.length} of ${p.moves.length} meme pools have full weekly figures.`
    : 'No weekly figures available.'
  const moves = p.partial ? coverage : `Biggest gain · ${mover(p.gain)}\nBiggest drop · ${mover(p.drop)}`
  const heading = story ? `Weekly Damage Report · ${dates(p)}` : `${title} · ${p.id} · ${dates(p)}`
  const credit = `${attribution} · ${disclaimer}`
  const link = `https://stonklana.com/week/${p.id}`
  const observations = complete.map((m) => `${mover(m)} · ${usd(m.volumeUsd)} volume`)
  const detail = p.partial && observations.length ? '\n\n' + observations.join('  \n') : ''
  const example = p.partial && observations.length ? `\nExample · ${observations[0]}` : ''
  const warning = p.partial ? 'Private preview · Incomplete data. ' : ''
  const sources = story?.sources.map((s) => `[${s.label}](${s.url})`).join(' · ')
  const body = [story?.marketLead, story?.marketDetail, ...(story?.body ?? []), sources].filter(Boolean).join('\n\n')
  const report = story?.report
  const article = report
    ? [
        report.deck,
        ...report.sections.map((s) =>
          ['## ' + s.heading, ...s.paragraphs, s.cite.map((c) => `[${c.label}](${c.url})`).join(' · ')].join('\n\n'),
        ),
      ].join('\n\n')
    : body
  const thread = story
    ? [
        ...(story.marketLead ? [story.marketLead] : []),
        ...(story.dispatch
          ? [
              story.dispatch,
              story.sources
                .slice(0, 2)
                .map((s) => s.label + ' ' + (s.address ? compactAddress(s.address) + ' ' : '') + s.url)
                .join('\n'),
            ]
          : []),
        ...story.posts,
        ...(story.fieldNote
          ? [
              story.fieldNote,
              story.sources
                .filter((s) => s.address)
                .slice(0, 2)
                .map((s) => s.label + ' ' + s.url)
                .join('\n'),
            ]
          : []),
        `${dates(p)}\n${p.partial ? coverage : link}${p.scan ? ' Meme scan covered ' + p.scan.scanned + ' of ' + p.scan.eligible + ' eligible wrappers.' : ''}\nData provided by CoinGecko ${url}\n${credit}`,
      ]
    : []
  const posts = story
    ? thread.map((post, i) => `${i + 1}/${thread.length} ${i === 0 ? warning : ''}${post}`)
    : [
        `1/3 ${heading}\n${p.market ? marketLine(p) : summary}`,
        `2/3 ${moves}${example}\n${scope(p)}`,
        `3/3 ${p.partial ? 'Local preview · Incomplete data' : link}\nData provided by CoinGecko ${url}\n${credit}`,
      ]
  if (posts.some((post) => post.length > 280)) throw new Error('Review X post length')
  const files = story
    ? {
        'page.txt': `${story.headline}\n\n${warning}${heading}\n\n${body}\n\n${summary}\n${scope(p)}\n${credit}`,
        'reddit.md': `# ${warning}${story.headline}\n\n${story.reddit}\n\n${body}\n\n${heading}\n\n${summary}\n${moves}${detail}\n\n${scope(p)}\n\n${p.partial ? 'Local preview' : `[Full recap](${link})`} · [Data provided by CoinGecko](${url}) · ${credit}`,
        'x.txt': posts.join('\n\n'),
      }
    : {
        'page.txt': `${summary}\n\n${heading}\n${scope(p)}\n${credit}`,
        'reddit.md': `# ${heading}\n\n${summary}\n\n${moves.replace('\n', '  \n')}${detail}\n\n${scope(p)}\n\n${p.partial ? 'Local preview' : `[Full recap](${link})`} · [Data provided by CoinGecko](${url}) · ${credit}`,
        'x.txt': posts.join('\n\n'),
      }
  if (story && report) {
    const foot = [marketLine(p), coverage, scope(p), p.partial ? 'Local preview · Rankings unavailable' : link].join(
      ' ',
    )
    files['reddit.md'] = [
      `# ${warning}${story.headline}`,
      story.reddit,
      article,
      heading,
      foot,
      `[Data provided by CoinGecko](${url}) · ${credit}`,
    ].join('\n\n')
    files['page.txt'] = [story.headline, warning + heading, article.replaceAll('## ', ''), foot, credit].join('\n\n')
  }
  for (const text of Object.values(files)) checkCopy(text)
  return files
}
