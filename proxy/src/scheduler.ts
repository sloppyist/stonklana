import { errorMessage, silentLogger, type Logger } from './log.ts'

export type Job = {
  name: string
  intervalMs: number
  run: () => Promise<void>
}

export type JobStatus = {
  name: string
  running: boolean
  lastStartedAt: string | null
  lastFinishedAt: string | null
  lastOutcome: 'ok' | 'failed' | null
  skippedOverlaps: number
}

/**
 * Interval runner. Each job has an in-flight guard: if a run is still going when the next tick
 * (or a manual trigger) arrives, that tick is skipped and logged as `run.skipped_overlap`, never
 * queued or run concurrently. A job's own exceptions are caught here (`run.failed`) so a failure
 * never kills the timer. Jobs publish via `Publisher` themselves.
 */
export class Scheduler {
  private readonly jobs = new Map<string, { job: Job; status: JobStatus; timer: NodeJS.Timeout | null }>()

  constructor(
    private readonly log: Logger = silentLogger,
    private readonly now: () => Date = () => new Date(),
  ) {}

  add(job: Job): void {
    if (this.jobs.has(job.name)) throw new Error(`duplicate job ${job.name}`)
    this.jobs.set(job.name, {
      job,
      timer: null,
      status: { name: job.name, running: false, lastStartedAt: null, lastFinishedAt: null, lastOutcome: null, skippedOverlaps: 0 },
    })
  }

  /** Run one job now unless it is already running. Resolves when the run ends; false if skipped. */
  async runNow(name: string): Promise<boolean> {
    const entry = this.jobs.get(name)
    if (!entry) throw new Error(`unknown job ${name}`)
    const { job, status } = entry
    if (status.running) {
      status.skippedOverlaps += 1
      this.log.warn('run.skipped_overlap', { job: name })
      return false
    }
    status.running = true
    status.lastStartedAt = this.now().toISOString()
    const started = Date.now()
    try {
      await job.run()
      status.lastOutcome = 'ok'
    } catch (error) {
      status.lastOutcome = 'failed'
      this.log.error('run.failed', { job: name, error: errorMessage(error) })
    } finally {
      status.running = false
      status.lastFinishedAt = this.now().toISOString()
      this.log.info('run.finished', { job: name, outcome: status.lastOutcome, durationMs: Date.now() - started })
    }
    return true
  }

  /** Start the interval timers. Does not run anything immediately; call `runNow` for that. */
  start(): void {
    for (const [name, entry] of this.jobs) {
      if (entry.timer) continue
      entry.timer = setInterval(() => void this.runNow(name), entry.job.intervalMs)
      entry.timer.unref()
    }
  }

  stop(): void {
    for (const entry of this.jobs.values()) {
      if (entry.timer) clearInterval(entry.timer)
      entry.timer = null
    }
  }

  statuses(): JobStatus[] {
    return [...this.jobs.values()].map((e) => ({ ...e.status }))
  }
}
