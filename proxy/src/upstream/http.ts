import { errorMessage, silentLogger, type Logger } from '../log.ts'

export class UpstreamError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    readonly url: string,
  ) {
    super(message)
    this.name = 'UpstreamError'
  }
}

export type HttpClientOptions = {
  /** Label for logs (e.g. "coingecko"). */
  name: string
  fetch?: typeof fetch
  /** Minimum gap between the START of two requests through this client. */
  minIntervalMs: number
  maxRetries?: number
  /** First retry delay; doubles each attempt. A 429 `Retry-After` takes precedence (capped). */
  baseDelayMs?: number
  maxDelayMs?: number
  timeoutMs?: number
  headers?: Record<string, string>
  sleep?: (ms: number) => Promise<void>
  now?: () => number
  log?: Logger
}

export type HttpClient = {
  getJson(url: string, init?: { headers?: Record<string, string> }): Promise<unknown>
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * A rate-limited, retrying JSON GET client. Requests are serialised: each waits for the previous
 * one's slot, so a client never exceeds 1 request per `minIntervalMs`, even under concurrent
 * callers. Retries: network errors, 429 (honours Retry-After) and 5xx. Other statuses fail at once.
 * The configured headers (which may carry an API key) are never logged.
 */
export function createHttpClient(options: HttpClientOptions): HttpClient {
  const doFetch = options.fetch ?? fetch
  const sleep = options.sleep ?? defaultSleep
  const now = options.now ?? Date.now
  const log = options.log ?? silentLogger
  const maxRetries = options.maxRetries ?? 3
  const baseDelay = options.baseDelayMs ?? 2_000
  const maxDelay = options.maxDelayMs ?? 60_000
  const timeoutMs = options.timeoutMs ?? 30_000

  let nextSlot = 0
  let queue: Promise<unknown> = Promise.resolve()

  /** Reserve the next start slot and wait for it. */
  function acquire(): Promise<void> {
    const ticket = queue.then(async () => {
      const wait = nextSlot - now()
      if (wait > 0) await sleep(wait)
      nextSlot = now() + options.minIntervalMs
    })
    queue = ticket.catch(() => {})
    return ticket
  }

  async function getJson(url: string, init?: { headers?: Record<string, string> }): Promise<unknown> {
    let attempt = 0
    for (;;) {
      await acquire()
      let retryAfterMs: number | null = null
      let failure: UpstreamError
      try {
        const response = await doFetch(url, {
          headers: { accept: 'application/json', ...options.headers, ...init?.headers },
          signal: AbortSignal.timeout(timeoutMs),
        })
        if (response.ok) {
          try {
            return await response.json()
          } catch (error) {
            throw new UpstreamError(`${options.name}: response is not JSON (${errorMessage(error)})`, response.status, url)
          }
        }
        const retryable = response.status === 429 || response.status >= 500
        failure = new UpstreamError(`${options.name}: HTTP ${response.status}`, response.status, url)
        if (!retryable) throw failure
        const header = Number(response.headers.get('retry-after'))
        if (Number.isFinite(header) && header > 0) retryAfterMs = header * 1000
        await response.body?.cancel().catch(() => {})
      } catch (error) {
        if (error instanceof UpstreamError && (error.status === null || error.status < 500) && error.status !== 429) {
          throw error
        }
        failure =
          error instanceof UpstreamError
            ? error
            : new UpstreamError(`${options.name}: network error (${errorMessage(error)})`, null, url)
      }
      if (attempt >= maxRetries) throw failure
      const delay = Math.min(maxDelay, retryAfterMs ?? baseDelay * 2 ** attempt)
      attempt += 1
      log.warn('upstream.retry', { upstream: options.name, status: failure.status, attempt, delayMs: delay })
      // Push the shared slot out: this retry and every queued request wait for it, so a
      // rate-limited host is not hammered by the callers behind us.
      nextSlot = Math.max(nextSlot, now() + delay)
    }
  }

  return { getJson }
}
