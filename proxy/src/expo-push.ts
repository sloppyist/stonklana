export type ExpoPushMessage = {
  to: string
  title: string
  body: string
  data?: Record<string, unknown>
  channelId?: string
  priority?: 'default' | 'normal' | 'high'
  ttl?: number
  collapseId?: string
  tag?: string
}

export type ExpoPushTicket = {
  status: 'ok' | 'error'
  id?: string
  message?: string
  details?: { error?: unknown; [key: string]: unknown }
}

export type ExpoPushReceipt = {
  status: 'ok' | 'error'
  message?: string
  details?: { error?: unknown; [key: string]: unknown }
}

export type ExpoPushClient = {
  send(messages: readonly ExpoPushMessage[]): Promise<ExpoPushTicket[]>
  getReceipts(ids: readonly string[]): Promise<Record<string, ExpoPushReceipt>>
}

export class ExpoPushApiError extends Error {
  constructor(
    message: string,
    readonly status: number | null = null,
  ) {
    super(message)
    this.name = 'ExpoPushApiError'
  }
}

type ErrorBody = { errors?: { code?: unknown; message?: unknown }[] }

function errorSummary(body: unknown, fallback: string): string {
  const errors = (body as ErrorBody | null)?.errors
  const first = Array.isArray(errors) ? errors[0] : undefined
  const code = typeof first?.code === 'string' ? first.code : null
  const message = typeof first?.message === 'string' ? first.message : null
  return [code, message].filter(Boolean).join(': ') || fallback
}

async function parseJson(response: Response): Promise<unknown> {
  try {
    return await response.json()
  } catch {
    throw new ExpoPushApiError('Expo push service returned a non-JSON response', response.status)
  }
}

function ticketsOf(body: unknown, expected: number): ExpoPushTicket[] {
  const data = (body as { data?: unknown } | null)?.data
  const tickets = Array.isArray(data) ? data : typeof data === 'object' && data !== null ? [data] : null
  if (!tickets || tickets.length !== expected) throw new ExpoPushApiError('Expo push service returned the wrong number of push tickets')
  for (const ticket of tickets) {
    if (typeof ticket !== 'object' || ticket === null || ((ticket as { status?: unknown }).status !== 'ok' && (ticket as { status?: unknown }).status !== 'error')) {
      throw new ExpoPushApiError('Expo push service returned a malformed push ticket')
    }
  }
  return tickets as ExpoPushTicket[]
}

function receiptsOf(body: unknown): Record<string, ExpoPushReceipt> {
  const data = (body as { data?: unknown } | null)?.data
  if (typeof data !== 'object' || data === null || Array.isArray(data)) throw new ExpoPushApiError('Expo push service returned malformed push receipts')
  for (const receipt of Object.values(data)) {
    if (typeof receipt !== 'object' || receipt === null || ((receipt as { status?: unknown }).status !== 'ok' && (receipt as { status?: unknown }).status !== 'error')) {
      throw new ExpoPushApiError('Expo push service returned a malformed push receipt')
    }
  }
  return data as Record<string, ExpoPushReceipt>
}

export function createExpoPushClient({
  accessToken = null,
  baseUrl = 'https://exp.host/--/api/v2/push',
  fetchImpl = fetch,
  timeoutMs = 15_000,
}: {
  accessToken?: string | null
  baseUrl?: string
  fetchImpl?: typeof fetch
  timeoutMs?: number
} = {}): ExpoPushClient {
  const base = baseUrl.replace(/\/+$/, '')

  async function post(path: string, body: unknown): Promise<unknown> {
    const headers: Record<string, string> = {
      accept: 'application/json',
      'content-type': 'application/json',
    }
    if (accessToken) headers.authorization = `Bearer ${accessToken}`
    let response: Response
    try {
      response = await fetchImpl(`${base}${path}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch (error) {
      throw new ExpoPushApiError(`Expo push service request failed: ${error instanceof Error ? error.message : String(error)}`)
    }
    const parsed = await parseJson(response)
    if (!response.ok) throw new ExpoPushApiError(errorSummary(parsed, `Expo push service answered ${response.status}`), response.status)
    return parsed
  }

  return {
    async send(messages) {
      if (messages.length === 0) return []
      if (messages.length > 100) throw new Error('Expo push send batches are limited to 100 messages')
      return ticketsOf(await post('/send', messages), messages.length)
    },
    async getReceipts(ids) {
      if (ids.length === 0) return {}
      if (ids.length > 1000) throw new Error('Expo push receipt batches are limited to 1000 ids')
      return receiptsOf(await post('/getReceipts', { ids }))
    },
  }
}
