import type { Story } from './editorial.ts'
import { Resvg } from '@resvg/resvg-js'
import { mkdir, readdir, writeFile, access } from 'node:fs/promises'
import { join } from 'node:path'
import { archiveEligible, weekWindow } from '../../shared/week.ts'
import type { WeeklyRecapPayload } from '../contract.ts'
import {
  breadth,
  marketLine,
  compactAddress,
  attribution,
  dates,
  disclaimer,
  measured,
  mover,
  scope,
  symbol,
  title,
  url,
  usd,
} from './drafts.ts'

const escape = (s: string) =>
  s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const rule =
  'Weeks are 7 days UTC. Week 1 starts on the first day of each quarter, and leftover days at a quarter end are not part of any week.'
const footer = `<footer>${rule}<br><a href="${url}">Data provided by CoinGecko</a> · <a href="${url}">${attribution}</a> · ${disclaimer}</footer>`

function layout(body: string, p?: WeeklyRecapPayload) {
  const name = `${title} · ${p ? p.id : 'Archive'}`
  const canonical = 'https://stonklana.com/' + (p ? 'week/' + p.id : 'weeks')
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${name}</title><link rel="canonical" href="${canonical}">
<meta property="og:title" content="${name}"><meta property="og:url" content="${canonical}">
${
  p
    ? `<meta property="og:type" content="article"><meta property="og:image" content="${canonical}/preview.png">
<meta property="og:image:alt" content="${title}, ${dates(p)}"><meta name="twitter:card" content="summary_large_image">`
    : ''
}
<style>
*{box-sizing:border-box}body{margin:0 auto;padding:28px 5vw;max-width:1100px;background:#101310;color:#f3f5eb;font:17px/1.55 system-ui;overflow-wrap:anywhere}
nav,section{display:flex;justify-content:space-between;gap:14px;flex-wrap:wrap}
nav,footer{padding:20px 0;border-block:1px solid #2d3329}footer{margin-top:40px}
a,strong{color:#d4f88a}h1{font-size:clamp(32px,6vw,60px);line-height:1.05;letter-spacing:-.045em;margin:24px 0}
p,footer,small{color:#a3aa9a}small{text-transform:uppercase;font:600 12px monospace;letter-spacing:1px}
article{flex:1 1 190px;background:#191d18;border:1px solid #2d3329;padding:18px;border-radius:16px}
article:nth-child(3):not(:last-child) strong{color:#f3a196}article:last-child strong{color:#f3f5eb}strong{display:block;font:600 20px/1.5 monospace;margin-top:10px}
ol{padding-left:32px}li{padding:12px 0;border-bottom:1px solid #2d3329}span{float:right;font-family:monospace}
i{display:block;background:#d4f88a;height:5px;margin-top:10px;border-radius:5px}
figure{max-width:760px;margin:22px 0;padding:16px 0;border-block:1px solid #394130}
.bars{display:grid;grid-template-columns:repeat(7,1fr);text-align:center;font:clamp(8px,2.48vw,15px)/1.6 monospace}
.axis{height:130px;position:relative;background:linear-gradient(transparent 49%,#55604b 50%,transparent 51%)}
.axis b{position:absolute;left:17%;width:66%}aside{font-size:14px;max-width:760px}
.market{display:block;max-width:760px;padding:20px 0;margin:12px 0;border-block:1px solid #394130}
.breadth{display:flex;gap:0;height:10px;margin:15px 0;background:#444940}
summary{cursor:pointer;color:#d4f88a}table{width:100%;font:clamp(10px,2.8vw,15px)/2 monospace;text-align:right}td:first-child,th:first-child{text-align:left}
.measure{display:grid;grid-template-columns:6ch 1fr 8ch;align-items:center;gap:12px;margin:8px 0;font:clamp(13px,3vw,17px) monospace}
.measure b:last-child{text-align:right}.scale{background:linear-gradient(90deg,#20261f 49.7%,#88937e 50%,#20261f 50.3%);padding:4px 0}.scale div{height:14px}
.compare small{display:block;margin-top:14px}
.letter{max-width:730px;margin:auto}.letter h1{text-wrap:balance}.letter h2{letter-spacing:-.03em;line-height:1.16;margin:0 0 12px}.letter p{font:18px/1.62 system-ui;color:#e2e6dc;margin:12px 0}.letter .deck{font-size:clamp(20px,3vw,24px);line-height:1.4;color:#d4f88a;margin:22px 0 30px}.letter aside{padding:0 0 9px;line-height:1.9}.item{border-top:1px solid #394130;padding:25px 0 16px}.letter a{text-underline-offset:4px}.data{margin:20px auto;max-width:760px}.data>summary{font-weight:bold;padding:15px;background:#22271f;border-radius:10px}
</style></head><body><nav><b>Stonklana</b>${p?.partial ? '<small>Local preview · Incomplete</small>' : '<a href="/weeks">Weekly archive</a>'}</nav>
<main>${body}</main>${footer}</body></html>`
}

function chart(p: WeeklyRecapPayload, story?: Story) {
  const m = story?.featured
  if (!m?.daily) return ''
  const values = m.daily.map((v) => v!)
  const peak = Math.max(...values.map(Math.abs), 0.001)
  return `<figure><small>${escape(symbol(m.coin))} · Daily USD returns · UTC</small><div class="bars">${values
    .map((v, i) => {
      const day = new Date(Date.parse(p.start) + 86400000 * i).toLocaleDateString('en-US', {
        weekday: 'short',
        timeZone: 'UTC',
      })
      const height = (Math.abs(v) / peak) * 48
      return `<div><div class="axis"><b style="height:${height}%;top:${v < 0 ? 50 : 50 - height}%;background:${v < 0 ? '#f3a196' : '#d4f88a'}"></b></div>${day}<br>${v > 0 ? '+' : ''}${Number(v.toPrecision(4))}%</div>`
    })
    .join('')}</div></figure>`
}

function comparisonChart(story: Story) {
  const pair = story.compare
  if (!pair) return ''
  const maximum = Math.max(...pair.flatMap((r) => [Math.abs(r.week), Math.abs(r.event.percent)]), 0.001)
  const date = pair[0]!.event.at
  const labels = [date.slice(0, 10) + ' · ' + date.slice(11, 16) + ' UTC hour', 'Full week']
  return `<figure class="compare">${labels
    .map(
      (label, i) =>
        `<small>${label} · USD</small>${pair
          .map((r) => {
            const v = i === 0 ? r.event.percent : r.week
            const width = (50 * Math.abs(v)) / maximum
            return `<div class="measure"><b>${escape(r.symbol)}</b><div class="scale"><div style="background:${v < 0 ? '#f3a196' : '#d4f88a'};margin-left:${v < 0 ? 50 - width : 50}%;width:${width}%"></div></div><b>${v > 0 ? '+' : ''}${v.toFixed(2)}%</b></div>`
          })
          .join('')}`,
    )
    .join('')}</figure>`
}
function marketTable(p: WeeklyRecapPayload) {
  if (!p.market) return ''
  const { up, down, all } = breadth(p)
  const width = (n: number) => (100 * n) / all
  return `<section class="market"><b>${marketLine(p)}</b><div class="breadth"><div style="background:#d4f88a;width:${width(up)}%"></div><div style="background:#f3a196;width:${width(down)}%"></div></div>
  <details><summary>Inspect all ${all} names and pools</summary>
  <p>DEX Screener supplied current Solana pools. We used the first wrapper per name in map order with a full week of GeckoTerminal candles. Prices and volume refer only to that pool. The map includes funds and private-market products. Earlier pools may be absent.</p>
  <table><thead><tr><th>Mapped name</th><th>Token</th><th>Week</th><th>Pool volume</th></tr></thead><tbody>
  ${p.market.map(({ ticker, sample: m }) => `<tr><td>${escape(ticker)}</td>${m ? `<td><a href="https://www.geckoterminal.com/solana/pools/${m.pool}">${escape(m.symbol)}</a></td><td>${m.percent > 0 ? '+' : ''}${Number(m.percent.toPrecision(4))}%</td><td>${usd(m.volumeUsd)}</td>` : '<td colspan="3">No complete sample</td>'}</tr>`).join('')}
  </tbody></table></details></section>`
}

function page(p: WeeklyRecapPayload, summary: string, story?: Story) {
  const updated = p.membershipAt ? ` Pair list updated ${p.membershipAt.slice(0, 16).replace('T', ' ')} UTC.` : ''
  const report = story?.report
  const close = report ? '</details>' : ''
  const intro = report
    ? `<div class="letter">
<small>Stonklana · Weekly Damage Report · ${dates(p)}</small>
<h1>${escape(story.headline)}</h1><p class="deck">${escape(report.deck)}</p>
${report.sections.map((part) => `<div class="item"><h2>${escape(part.heading)}</h2>${part.paragraphs.map((t) => `<p>${escape(t)}</p>`).join('')}<aside>${part.cite.map((c) => `<a href="${escape(c.url)}">${escape(c.label)}</a>`).join(' · ')}</aside></div>`).join('')}
</div>
<details class="data"><summary>Market data, charts and coverage${p.partial ? ' · Incomplete' : ''}</summary>
${marketTable(p)}${comparisonChart(story)}${chart(p, story)}
<p>${scope(p)}${updated} USD returns use the first open and last close of the UTC period. ${p.partial ? 'Weekly rankings are unavailable.' : ''}</p>`
    : `<h1>${story ? escape(story.headline) : title}</h1><small>${story ? 'Weekly Damage Report · ' : p.id + ' · '} ${dates(p)}</small>
${story?.marketLead ? `<p style="font-size:21px;max-width:65ch;color:#f3f5eb">${escape(story.marketLead)}</p>` : ''}
${marketTable(p)}
${story?.marketDetail ? `<p style="max-width:65ch;color:#f3f5eb;font-size:clamp(17px,3vw,20px)">${escape(story.marketDetail)}</p>${comparisonChart(story)}<h2>Meanwhile, in the paired memes</h2>` : ''}
${story ? story.body.map((line) => `<p style="color:#f3f5eb;max-width:65ch;font-size:clamp(17px,3vw,20px)">${escape(line)}</p>`).join('') : `<h2>${escape(summary)}</h2>`}
${chart(p, story)}
${story?.sources.length ? `<aside>${story.sources.map((s) => `<a href="${escape(s.url)}">${escape(s.label)}</a>`).join(' · ')}</aside>` : ''}
<p>${scope(p)}${updated} Figures use ${p.source} hourly candles from the week's first day 00:00 through its seventh day 23:59:59 UTC. Moves compare opening and closing USD prices.</p>`
  if (p.partial) {
    const rows = measured(p)
    const cards = rows.map(
      (m) => `<article><small>${escape(m.stock)} · ${escape(symbol(m.coin))}</small>
<strong>${usd(m.volumeUsd)}</strong><small>Pool volume</small><br>${m.percent! > 0 ? '+' : ''}${Number(m.percent!.toPrecision(4))}% price change</article>`,
    )
    return layout(
      `${intro}
${p.moves.length ? `<h2>Full weekly meme figures · ${rows.length} of ${p.moves.length} pools</h2><section>${cards.join('')}</section>` : ''}
<h2>Coverage gaps</h2><ul>${p.issues.map((issue) => `<li>${escape(symbol(issue))}</li>`).join('')}</ul>${close}`,
      p,
    )
  }
  const peak = p.leader?.volumeUsd || 1
  const cards = [
    ['Most volume', `${p.leader!.stock} · ${usd(p.leader!.volumeUsd)}`],
    ['Biggest gain', mover(p.gain)],
    ['Biggest drop', mover(p.drop)],
    ['Quietest', `${p.quietest!.stock} · ${usd(p.quietest!.volumeUsd)}`],
  ] as const
  return layout(
    `${intro}
<section>${cards.map(([label, value]) => `<article><small>${label}</small><strong>${escape(value)}</strong></article>`).join('')}</section>
<h2>Paired-meme volume</h2><ol>${p.board
      .map(
        (
          row,
        ) => `<li><span>${usd(row.volumeUsd)}</span>${escape(row.stock)} · ${row.coins} paired ${row.coins === 1 ? 'coin' : 'coins'}
<i style="width:${(100 * (row.volumeUsd ?? 0)) / peak}%"></i></li>`,
      )
      .join('')}</ol>
<section><a href="https://www.reddit.com/r/stonklana/">Discuss on Reddit</a><a href="https://app.stonklana.com/">Open in the app</a></section>${close}`,
    p,
  )
}

function preview(p: WeeklyRecapPayload, story?: Story) {
  const pair = story?.sources.slice(0, 2)
  const comparison = !p.market && pair?.length === 2 && pair.every((s) => s.address && s.label.length <= 21)
  const leader = p.leader
  const label = story?.report
    ? 'INSIDE THIS ISSUE'
    : p.market
      ? `Solana tokenized market · ${breadth(p).samples.length} of ${p.market.length} names measured`
      : leader
        ? `Most paired-meme volume · ${leader.coins} ${leader.coins === 1 ? 'coin' : 'coins'}`
        : 'Local preview · Rankings unavailable'
  const figure = story?.report
    ? escape(story.report.sections[0]!.heading)
    : p.market
      ? `${breadth(p).up} up   /   ${breadth(p).down} down   /   ${breadth(p).flat} flat`
      : leader
        ? `${escape(leader.stock)}   ${usd(leader.volumeUsd)}`
        : p.moves.length
          ? `${measured(p).length} of ${p.moves.length} pools complete`
          : 'No weekly figures available'
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
<rect width="1200" height="630" fill="#101310"/>
<g fill="#f3f5eb" font-family="DejaVu Sans" font-size="30">
<text x="62" y="85" fill="#d4f88a">STONKLANA   /   ${p.id.toUpperCase()}</text>
${p.market && p.partial ? `<text x="1130" text-anchor="end" y="85" font-size="24">Private preview · Incomplete coverage</text>` : ''}
${comparison && p.partial ? `<text x="1130" text-anchor="end" y="85" font-size="24">Private preview · ${figure}</text>` : ''}
<text x="62" y="188" font-size="${story ? Math.min(64, Math.floor(1640 / story.headline.length)) : 68}" font-family="${story ? 'DejaVu Sans Mono' : 'DejaVu Sans'}" font-weight="bold">${story ? escape(story.headline) : title}</text>
<text x="62" y="254">${dates(p)}</text>
<rect x="60" y="304" width="1080" height="190" rx="26" fill="#22271f"/>
${
  comparison
    ? pair
        .map(
          (s, i) =>
            `<text x="${95 + i * 530}" y="365">${escape(s.label)}</text><text x="${95 + i * 530}" y="446" font-family="DejaVu Sans Mono" font-size="53" fill="#d4f88a">${compactAddress(s.address!)}</text>`,
        )
        .join('')
    : `<text x="92" y="369">${label}</text>
<text x="92" y="452" fill="#d4f88a" font-size="${story?.report ? Math.min(51, Math.floor(1450 / story.report.sections[0]!.heading.length)) : 56}" font-family="${story?.report ? 'DejaVu Sans Mono' : 'DejaVu Sans'}">${figure}</text>`
}
<a href="${url}"><text x="62" y="572" font-size="26">${attribution} · coingecko.com/en/api</text></a>
<text x="850" y="572" font-size="26">${disclaimer}</text></g></svg>`
}

export async function archive(root: string, now: Date) {
  const weeks = join(root, 'weeks')
  await mkdir(weeks, { recursive: true })
  await mkdir(join(root, 'week'), { recursive: true })
  const entries = await readdir(join(root, 'week'), { withFileTypes: true })
  const ids: string[] = []
  for (const entry of entries) {
    if (!entry.isDirectory() || !archiveEligible(entry.name, now)) continue
    await access(join(root, 'week', entry.name, 'index.html'))
    ids.push(entry.name)
  }
  ids.sort((a, b) => weekWindow(b).start.localeCompare(weekWindow(a).start))
  const list = ids
    .map((id) => {
      const w = weekWindow(id)
      return `<li><a href="/week/${id}">${id} · ${w.start.slice(0, 10)} to ${w.end.slice(0, 10)} UTC</a></li>`
    })
    .join('')
  await writeFile(
    join(weeks, 'index.html'),
    layout(
      `<h1>${title}</h1>${list ? '<ul>' + list + '</ul>' : '<p>First recap pending for January 1–7, 2027. Available after the week ends and review is complete.</p>'}`,
    ),
  )
}

export async function renderWeek(dir: string, p: WeeklyRecapPayload, summary: string, story?: Story) {
  const svg = preview(p, story)
  const png = new Resvg(svg).render().asPng()
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'preview.svg'), svg)
  await writeFile(join(dir, 'preview.png'), png)
  await writeFile(join(dir, 'index.html'), page(p, summary, story))
}

export async function publish(root: string, p: WeeklyRecapPayload, summary: string, now: Date, story?: Story) {
  if (p.partial || !archiveEligible(p.id, now)) throw new Error('Ineligible week')
  await renderWeek(join(root, 'week', p.id), p, summary, story)
  await archive(root, now)
}
