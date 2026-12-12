import { watchlistBody, weeklyHighlights } from './watchlist.ts'
import type { StonksPayload } from '../contract.ts'
import type { ExpoPushClient, ExpoPushMessage } from '../expo-push.ts'
import { errorMessage, silentLogger, type Logger } from '../log.ts'
import type { Envelope, Publisher } from '../publish.ts'
import type { PushTokenStore, StoredPushToken } from '../push-tokens.ts'
import { STONKS_SNAPSHOT } from './stonks.ts'

export const PUSH_RECAP_CHANNEL = 'stonk-recaps'
export const PUSH_RECEIPT_DELAY_MS = 15 * 60_000

export type Recap = {
  slug: string
  title: string
  body: string
  url: string
}

export type RecapPlan = { status: 'ready'; recap: Recap } | { status: 'skip'; reason: 'missing' | 'empty' | 'stale' | 'age-unknown' }

const pairs = (count: number) => `${count} ${count === 1 ? 'pair' : 'pairs'}`

function compactUsd(value: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    notation: 'compact',
    maximumFractionDigits: value >= 100_000 ? 0 : 1,
  }).format(value)
}

function leaderOf(stocks: StonksPayload['stocks']): StonksPayload['stocks'][number] {
  return [...stocks].sort(
    (a, b) =>
      (b.volume24h ?? -1) - (a.volume24h ?? -1) || (b.pairCount ?? -1) - (a.pairCount ?? -1) || a.stock.slug.localeCompare(b.stock.slug),
  )[0]!
}

export function buildStonkRecap(snapshot: Envelope<StonksPayload> | null, now: Date = new Date()): RecapPlan {
  if (!snapshot) return { status: 'skip', reason: 'missing' }
  if (snapshot.data.stocks.length === 0) return { status: 'skip', reason: 'empty' }
  const observedAt = snapshot.observedFrom === null ? Number.NaN : Date.parse(snapshot.observedFrom)
  if (Number.isNaN(observedAt)) return { status: 'skip', reason: 'age-unknown' }
  const refreshIntervalMs = snapshot.refreshIntervalMs && snapshot.refreshIntervalMs > 0 ? snapshot.refreshIntervalMs : 120_000
  if (now.getTime() - observedAt > 2 * refreshIntervalMs) return { status: 'skip', reason: 'stale' }

  const leader = leaderOf(snapshot.data.stocks)
  const symbol = leader.stock.symbol
  const body =
    leader.volume24h === null
      ? `${symbol} leads the Stonks board with ${pairs(leader.pairCount)}`
      : `${symbol} led paired-meme volume today: ${compactUsd(leader.volume24h)} across ${pairs(leader.pairCount)}`
  return {
    status: 'ready',
    recap: {
      slug: leader.stock.slug,
      title: 'Stonk recap',
      body,
      url: `stonklana://stonks/${encodeURIComponent(leader.stock.slug)}`,
    },
  }
}

export function deviceNotRegistered(details: unknown): boolean {
  return typeof details === 'object' && details !== null && (details as { error?: unknown }).error === 'DeviceNotRegistered'
}

export type PushRecapResult = {
  status: 'sent' | 'skipped'
  reason?: string
  recipients: number
  accepted: number
  unregistered: number
  failed: number
}

export type ReceiptScheduler = (task: () => Promise<void>, delayMs: number) => void

function defaultReceiptScheduler(log: Logger): ReceiptScheduler {
  return (task, delayMs) => {
    const timer = setTimeout(() => {
      task().catch((error) => log.warn('push_recap.receipts_failed', { error: errorMessage(error) }))
    }, delayMs)
    timer.unref()
  }
}

function dueTokens(tokens: readonly StoredPushToken[], now: Date, intervalMs: number): StoredPushToken[] {
  return tokens.filter((record) => {
    if (!record.lastSentAt) return true
    const sentAt = Date.parse(record.lastSentAt)
    const cadence = record.watchlist?.length ? Math.max(intervalMs, 7 * 86_400_000) : intervalMs
    return Number.isNaN(sentAt) || now.getTime() - sentAt >= cadence
  })
}

export async function runPushRecap({
  publisher,
  store,
  client,
  intervalMs,
  now = () => new Date(),
  log = silentLogger,
  scheduleReceiptCheck,
  receiptDelayMs = PUSH_RECEIPT_DELAY_MS,
}: {
  publisher: Publisher
  store: PushTokenStore
  client: ExpoPushClient
  intervalMs: number
  now?: () => Date
  log?: Logger
  scheduleReceiptCheck?: ReceiptScheduler
  receiptDelayMs?: number
}): Promise<PushRecapResult> {
  const at = now()
  const snapshot = await publisher.readEnvelope<StonksPayload>(STONKS_SNAPSHOT)
  const plan = buildStonkRecap(snapshot, at)
  if (plan.status === 'skip') {
    log.info('push_recap.skipped', { reason: plan.reason })
    return { status: 'skipped', reason: plan.reason, recipients: 0, accepted: 0, unregistered: 0, failed: 0 }
  }

  const due = dueTokens(store.list(), at, intervalMs)
  const keys = new Set(due.flatMap((record) => record.watchlist ?? []))
  const highlights = await weeklyHighlights(publisher, snapshot!.data, keys, at)
  const recipients = due.flatMap<{ token: string; body: string; data: Record<string, unknown> }>((record) => {
    if (!record.watchlist?.length)
      return [{ token: record.token, body: plan.recap.body, data: { url: plan.recap.url, slug: plan.recap.slug } }]
    const body = watchlistBody(record.watchlist, highlights)
    return body ? [{ token: record.token, body, data: { watchlist: true } }] : []
  })
  if (recipients.length === 0) {
    log.info('push_recap.skipped', { reason: 'no-due-tokens' })
    return { status: 'skipped', reason: 'no-due-tokens', recipients: 0, accepted: 0, unregistered: 0, failed: 0 }
  }

  const schedule = scheduleReceiptCheck ?? defaultReceiptScheduler(log)
  const scheduleReceipts = (receiptTokens: Map<string, string>) => {
    if (receiptTokens.size === 0) return
    schedule(async () => {
      try {
        const receipts = await client.getReceipts([...receiptTokens.keys()])
        const staleTokens = Object.entries(receipts)
          .filter(([, receipt]) => receipt.status === 'error' && deviceNotRegistered(receipt.details))
          .map(([id]) => receiptTokens.get(id))
          .filter((token): token is string => typeof token === 'string')
        if (staleTokens.length > 0) {
          const removed = await store.removeMany(staleTokens)
          log.info('push_recap.receipts_pruned', { tokens: removed })
        }
      } catch (error) {
        log.warn('push_recap.receipts_failed', { error: errorMessage(error) })
      }
    }, receiptDelayMs)
  }
  let accepted = 0
  let unregistered = 0
  let failed = 0

  for (let offset = 0; offset < recipients.length; offset += 100) {
    const batch = recipients.slice(offset, offset + 100)
    const messages: ExpoPushMessage[] = batch.map((record) => ({
      to: record.token,
      title: record.data.watchlist ? 'Your weekly watchlist' : plan.recap.title,
      body: record.body,
      data: record.data,
      channelId: PUSH_RECAP_CHANNEL,
      priority: 'normal',
      ttl: 12 * 60 * 60,
      collapseId: 'stonk-recap',
      tag: 'stonk-recap',
    }))
    const tickets = await client.send(messages)
    const receiptTokens = new Map<string, string>()
    const acceptedTokens: string[] = []
    const unregisteredTokens: string[] = []
    tickets.forEach((ticket, index) => {
      const token = batch[index]!.token
      if (ticket.status === 'ok') {
        acceptedTokens.push(token)
        if (ticket.id) receiptTokens.set(ticket.id, token)
        return
      }
      failed += 1
      if (deviceNotRegistered(ticket.details)) unregisteredTokens.push(token)
      else log.warn('push_recap.ticket_failed', { error: ticket.details?.error ?? ticket.message ?? 'unknown' })
    })
    if (acceptedTokens.length > 0) await store.markSent(acceptedTokens, at)
    if (unregisteredTokens.length > 0) await store.removeMany(unregisteredTokens)
    accepted += acceptedTokens.length
    unregistered += unregisteredTokens.length
    scheduleReceipts(receiptTokens)
  }

  log.info('push_recap.sent', { recipients: recipients.length, accepted, unregistered, failed, slug: plan.recap.slug })
  return { status: 'sent', recipients: recipients.length, accepted, unregistered, failed }
}
