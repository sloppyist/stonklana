import { Resvg } from '@resvg/resvg-js'
import { mkdir, readdir, writeFile, access } from 'node:fs/promises'
import { join } from 'node:path'
import { archiveEligible, weekWindow } from '../../shared/week.ts'
import type { WeeklyRecapPayload } from '../contract.ts'
import { attribution, dates, disclaimer, mover, title, url, usd } from './drafts.ts'

const escape = (s: string) =>
  s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const rule = 'Weeks are 7 days UTC. Week 1 starts on the first day of each quarter, and leftover days at a quarter end are not part of any week.'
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
article:nth-child(3) strong{color:#f3a196}article:last-child strong{color:#f3f5eb}strong{display:block;font:600 20px/1.5 monospace;margin-top:10px}
ol{padding-left:32px}li{padding:12px 0;border-bottom:1px solid #2d3329}span{float:right;font-family:monospace}
i{display:block;background:#d4f88a;height:5px;margin-top:10px;border-radius:5px}
</style></head><body><nav><b>Stonklana</b><a href="/weeks">Weekly archive</a></nav>
<main>${body}</main>${footer}</body></html>`
}

function page(p: WeeklyRecapPayload, summary: string) {
  const peak = p.leader?.volumeUsd || 1
  const cards = [
    ['Most volume', `${p.leader!.stock} · ${usd(p.leader!.volumeUsd)}`],
    ['Biggest gain', mover(p.gain)],
    ['Biggest drop', mover(p.drop)],
    ['Quietest', `${p.quietest!.stock} · ${usd(p.quietest!.volumeUsd)}`],
  ] as const
  return layout(
    `<h1>${title}</h1><small>${p.id} · ${dates(p)}</small>
<h2>${escape(summary)}</h2>
<p>${p.population} Pair list updated ${p.membershipAt!.slice(0, 16).replace('T', ' ')} UTC. All figures use ${p.source} hourly candles from the week's first day 00:00 through its seventh day 23:59:59 UTC. Moves compare opening and closing USD prices.</p>
<section>${cards.map(([label, value]) => `<article><small>${label}</small><strong>${escape(value)}</strong></article>`).join('')}</section>
<h2>Paired-meme volume</h2><ol>${p.board
      .map(
        (
          row,
        ) => `<li><span>${usd(row.volumeUsd)}</span>${escape(row.stock)} · ${row.coins} paired ${row.coins === 1 ? 'coin' : 'coins'}
<i style="width:${(100 * (row.volumeUsd ?? 0)) / peak}%"></i></li>`,
      )
      .join('')}</ol>
<section><a href="https://www.reddit.com/r/stonklana/">Discuss on Reddit</a><a href="https://app.stonklana.com/">Open in the app</a></section>`,
    p,
  )
}

function preview(p: WeeklyRecapPayload) {
  const leader = p.leader!
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
<rect width="1200" height="630" fill="#101310"/>
<g fill="#f3f5eb" font-family="DejaVu Sans" font-size="30">
<text x="62" y="85" fill="#d4f88a">STONKLANA   /   ${p.id.toUpperCase()}</text>
<text x="62" y="188" font-size="68" font-weight="bold">${title}</text>
<text x="62" y="254">${dates(p)}</text>
<rect x="60" y="304" width="1080" height="190" rx="26" fill="#22271f"/>
<text x="92" y="369">Most paired-meme volume · ${leader.coins} ${leader.coins === 1 ? 'coin' : 'coins'}</text>
<text x="92" y="452" fill="#d4f88a" font-size="56">${escape(leader.stock)}   ${usd(leader.volumeUsd)}</text>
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
      `<h1>${title}</h1>${list ? '<ul>' + list + '</ul>' : '<p>First recap pending for January 4–10, 2027. Available after the week ends and review is complete.</p>'}`,
    ),
  )
}

export async function publish(root: string, p: WeeklyRecapPayload, summary: string, now: Date) {
  const dir = join(root, 'week', p.id)
  const svg = preview(p)
  const png = new Resvg(svg).render().asPng()
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'preview.svg'), svg)
  await writeFile(join(dir, 'preview.png'), png)
  await writeFile(join(dir, 'index.html'), page(p, summary))
  await archive(root, now)
}
