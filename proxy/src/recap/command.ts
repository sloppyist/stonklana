import { createHash } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { archiveEligible, weekWindow } from '../../shared/week.ts'
import type { WeeklyRecapPayload } from '../contract.ts'
import { weeklyRecap } from './data.ts'
import { drafts } from './drafts.ts'
import { archive, publish } from './site.ts'

type Options = {
  root: string
  now: Date
  build: (id: string) => Promise<WeeklyRecapPayload>
}

export async function run(args: string[], { root, now, build }: Options) {
  const [action, id, flag, ...extra] = args
  const output = join(root, 'publish')
  if (action === 'archive' && !id) return archive(output, now)
  if (!id || extra.length || (flag && (action !== 'build' || !['--dry-run', '--clean'].includes(flag)))) {
    throw new Error('Expected build <id> [--dry-run|--clean], review <id>, publish <id> or archive')
  }
  weekWindow(id)
  const dry = flag === '--dry-run'
  const scratch = join(root, 'dry-run', id)
  if (flag === '--clean') return rm(scratch, { recursive: true, force: true })
  if (!dry && !archiveEligible(id, now))
    throw new Error('Only completed weeks from 2027-q1-w1 are eligible. Use --dry-run.')
  const dir = dry ? scratch : join(root, 'review', id)
  const payload = join(dir, 'payload.json')
  const approval = join(dir, 'reviewed.sha256')
  if (action === 'build') {
    // A failed rebuild must not leave an older draft approved for publication.
    await rm(approval, { force: true })
    const p = weeklyRecap.parse(await build(id))
    const files = drafts(p)
    await mkdir(dir, { recursive: true, mode: 0o700 })
    await writeFile(payload, JSON.stringify(p, null, 2))
    for (const [file, text] of Object.entries(files)) await writeFile(join(dir, file), text)
    return { dir, partial: p.partial, issues: p.issues }
  }
  if (action !== 'review' && action !== 'publish') throw new Error('Unknown recap command')
  const raw = await readFile(payload, 'utf8')
  const p = weeklyRecap.parse(JSON.parse(raw))
  if (p.id !== id || p.partial) throw new Error('Mismatched or partial week')
  const files = drafts(p)
  const hash = createHash('sha256').update(raw)
  for (const [file, text] of Object.entries(files)) {
    if ((await readFile(join(dir, file), 'utf8')) !== text) throw new Error('Draft changed. Regenerate and review.')
    hash.update(text)
  }
  const digest = hash.digest('hex')
  if (action === 'review') return writeFile(approval, digest)
  if ((await readFile(approval, 'utf8').catch(() => null)) !== digest) throw new Error('Review required')
  await publish(output, p, files['page.txt'].split('\n')[0]!, now)
}
