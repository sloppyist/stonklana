/**
 * Structured logging: one JSON object per line. Events are dotted names; the job modules use
 * `refresh.ok`, `refresh.empty` (a valid empty result, published) and `refresh.failed` (nothing
 * published, last good snapshot still served) so the three are always distinguishable.
 * Never pass secrets in fields.
 */
export type LogFields = Record<string, unknown>

export type Logger = {
  info(event: string, fields?: LogFields): void
  warn(event: string, fields?: LogFields): void
  error(event: string, fields?: LogFields): void
}

export function consoleLogger(now: () => Date = () => new Date()): Logger {
  const write = (level: string, event: string, fields: LogFields = {}) => {
    const line = JSON.stringify({ t: now().toISOString(), level, event, ...fields })
    if (level === 'error' || level === 'warn') console.error(line)
    else console.log(line)
  }
  return {
    info: (event, fields) => write('info', event, fields),
    warn: (event, fields) => write('warn', event, fields),
    error: (event, fields) => write('error', event, fields),
  }
}

export type LogEntry = { level: 'info' | 'warn' | 'error'; event: string; fields: LogFields }

/** Collects entries in memory (tests). */
export function memoryLogger(): Logger & { entries: LogEntry[] } {
  const entries: LogEntry[] = []
  const push = (level: LogEntry['level']) => (event: string, fields: LogFields = {}) => {
    entries.push({ level, event, fields })
  }
  return { entries, info: push('info'), warn: push('warn'), error: push('error') }
}

export const silentLogger: Logger = { info() {}, warn() {}, error() {} }

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
