import type { MintMap } from '../mint-map.ts'
import { overall } from './overall.ts'
import { isDeepStrictEqual } from 'node:util'
import { brief, readStory, researchSchema } from './editorial.ts'
import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { archiveEligible, weekWindow } from '../../shared/week.ts'
import type { WeeklyRecapPayload } from '../contract.ts'
import { weeklyRecap } from './data.ts'
import { drafts } from './drafts.ts'
import { archive, publish, renderWeek } from './site.ts'

type Options = {
  marketMap?: () => Promise<MintMap>
  root: string
  now: Date
  build: (id: string) => Promise<WeeklyRecapPayload>
}

export async function run(args: string[], { root, now, build, marketMap }: Options) {
  const [action = '', id, flag, ...extra] = args
  const output = join(root, 'publish')
  if (action === 'archive' && !id) return archive(output, now)
  if (
    !id ||
    extra.length ||
    (flag &&
      !(['brief', 'edit'].includes(action) && flag === '--preview') &&
      (action !== 'build' || !['--dry-run', '--clean'].includes(flag)))
  ) {
    throw new Error(
      'Expected build <id> [--dry-run|--clean], preview <id>, brief|edit <id> [--preview], review <id>, publish <id> or archive',
    )
  }
  weekWindow(id)
  const dry = flag === '--dry-run'
  const scratch = join(root, 'dry-run', id)
  if (flag === '--clean') return rm(scratch, { recursive: true, force: true })
  const preview = action === 'preview' || flag === '--preview'
  if (!dry && !preview && !archiveEligible(id, now))
    throw new Error('Only completed weeks from 2027-q1-w1 are eligible. Use --dry-run.')
  const dir = dry ? scratch : join(root, preview ? 'preview' : 'review', id)
  const payload = join(dir, 'payload.json')
  const response = join(dir, 'response.json')
  const approval = join(dir, 'reviewed.sha256')
  if (action === 'build' || action === 'preview') {
    // A failed rebuild must not leave an older draft approved for publication.
    await rm(approval, { force: true })
    const p = weeklyRecap.parse(await build(id))
    if (p.id !== id) throw new Error('Mismatched week')
    const files = drafts(p)
    await mkdir(dir, { recursive: true, mode: 0o700 })
    // Retain authored prose when replacing a dataset. Never reuse it automatically.
    await rename(response, join(dir, 'response-' + Date.now() + '.json')).catch((error) => {
      if (error.code !== 'ENOENT') throw error
    })
    await rm(join(dir, 'brief.md'), { force: true })
    if (!preview)
      for (const name of ['index.html', 'preview.svg', 'preview.png']) await rm(join(dir, name), { force: true })
    await writeFile(payload, JSON.stringify(p, null, 2))
    for (const [file, text] of Object.entries(files)) await writeFile(join(dir, file), text)
    if (preview) await renderWeek(dir, p, files['page.txt'].split('\n')[0]!)
    return { dir, partial: p.partial, issues: p.issues }
  }
  if (!['brief', 'edit', 'review', 'publish'].includes(action)) throw new Error('Unknown recap command')
  const raw = await readFile(payload, 'utf8')
  const p = weeklyRecap.parse(JSON.parse(raw))
  if (p.id !== id || (!preview && p.partial)) throw new Error('Mismatched or partial week')
  if (marketMap && !preview) {
    const checked = await overall(p, await marketMap(), join(root, 'stocks', id))
    if (!p.market || !isDeepStrictEqual(checked.market, p.market))
      throw Error('Rebuild overall market recap before review')
  }
  const notes = await readFile(join(dir, 'research.json'), 'utf8').catch((error) => {
    if (error.code === 'ENOENT') return null
    throw error
  })
  const research = notes === null ? undefined : researchSchema.parse(JSON.parse(notes))
  if (action === 'brief') return writeFile(join(dir, 'brief.md'), brief(p, research))
  if (action === 'edit') await rm(approval, { force: true })
  const editorial = await readFile(response, 'utf8').catch((error) => {
    if (error.code === 'ENOENT' && action !== 'edit') return null
    throw error
  })
  const story = editorial === null ? undefined : readStory(p, JSON.parse(editorial), research)
  if (research && !story) throw Error('Research requires editorial draft')
  const files = drafts(p, story)
  if (action === 'edit') {
    for (const [file, text] of Object.entries(files)) await writeFile(join(dir, file), text)
    await renderWeek(dir, p, files['page.txt'].split('\n')[0]!, story)
    return { dir, partial: p.partial }
  }
  const hash = createHash('sha256').update(raw)
  if (notes !== null) hash.update(notes)
  if (editorial !== null) hash.update(editorial)
  for (const [file, text] of Object.entries(files)) {
    if ((await readFile(join(dir, file), 'utf8')) !== text) throw new Error('Draft changed. Regenerate and review.')
    hash.update(text)
  }
  const digest = hash.digest('hex')
  if (action === 'review') return writeFile(approval, digest)
  if ((await readFile(approval, 'utf8').catch(() => null)) !== digest) throw new Error('Review required')
  await publish(output, p, files['page.txt'].split('\n')[0]!, now, story)
}
