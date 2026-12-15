import { existsSync } from 'node:fs'
import { loadConfig } from './config.ts'
import { PushTokenStore } from './push-tokens.ts'

const [action, id, ...extra] = process.argv.slice(2)
const { tokensPath } = loadConfig().push
if (!existsSync(tokensPath + '.sqlite')) throw new Error('Push database missing. Check PUSH_TOKENS_PATH and working directory.')
const store = new PushTokenStore(tokensPath)
if (action === 'list' && !id) {
  for (const row of store.reviews()) {
    console.log(JSON.stringify({ ...row, expires: new Date(Number(row.expires)).toISOString() }))
  }
} else if ((action === 'approve' || action === 'reject') && id && !extra.length) {
  const state = action === 'approve' ? 'approved' : 'rejected'
  if (!store.decideReview(id, state)) throw new Error('No pending review with that ID. List the queue again.')
  console.log(state, id)
} else {
  console.error('Usage: pnpm push:review list | approve ID | reject ID')
  process.exitCode = 1
}
