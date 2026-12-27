type GateOptions = {
  spacingMs?: number
  cooldownMs?: number
  maxQueue?: number
  now?: () => number
  sleep?: (ms: number) => Promise<void>
}

function unavailable(code: 'SOURCE_BUSY' | 'SOURCE_COOLDOWN', retryAfterMs: number) {
  const message = code === 'SOURCE_BUSY' ? 'Source queue full' : 'Source cooling down'
  return Object.assign(new Error(message), { code, status: 503, retryAfterMs })
}

/** Share one gate across all requests to the same upstream in this process. */
export class SourceGate {
  private readonly spacingMs: number
  private readonly cooldownMs: number | undefined
  private readonly maxQueue: number
  private readonly now: () => number
  private readonly sleep: (ms: number) => Promise<void>
  private readonly jobs = new Map<string, Promise<unknown>>()
  private tail = Promise.resolve()
  private lastStart = -Infinity
  private blockedUntil = 0
  private backoffMs = 0

  constructor(options: GateOptions = {}) {
    this.spacingMs = options.spacingMs ?? 2_500
    this.cooldownMs = options.cooldownMs
    this.maxQueue = options.maxQueue ?? 8
    this.now = options.now ?? Date.now
    this.sleep = options.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms)))
  }

  status() {
    return {
      retryAt: this.blockedUntil > this.now() ? this.blockedUntil : 0,
      pending: this.jobs.size,
    }
  }

  /** Stop all requests until the given time without counting it as a failure. */
  pause(ms: number) {
    this.blockedUntil = Math.max(this.blockedUntil, this.now() + ms)
  }

  /** Keys identify equivalent requests, including their result type. */
  run<T>(key: string, task: () => Promise<T>, spacing: () => number = () => this.spacingMs): Promise<T> {
    const existing = this.jobs.get(key)
    if (existing) return existing as Promise<T>

    const remaining = this.blockedUntil - this.now()
    if (remaining > 0) return Promise.reject(unavailable('SOURCE_COOLDOWN', remaining))
    if (this.jobs.size >= this.maxQueue) {
      return Promise.reject(unavailable('SOURCE_BUSY', this.spacingMs))
    }

    const job = this.tail.then(async () => {
      // Earlier jobs may have opened the circuit while this one was waiting.
      const delay = this.blockedUntil - this.now()
      if (delay > 0) throw unavailable('SOURCE_COOLDOWN', delay)
      // Spacing is read when the job starts, so it follows the latest throttle signal.
      const wait = this.lastStart + spacing() - this.now()
      if (wait > 0) await this.sleep(wait)
      this.lastStart = this.now()
      try {
        const result = await task()
        this.backoffMs = 0
        return result
      } catch (error) {
        this.recordFailure(error)
        throw error
      }
    })

    this.jobs.set(key, job)
    const release = () => { this.jobs.delete(key) }
    this.tail = job.then(release, release)
    return job
  }

  private recordFailure(error: unknown) {
    const { status, retryAfterMs } = (error ?? {}) as { status?: number, retryAfterMs?: number }
    const retry = typeof retryAfterMs === 'number' && Number.isFinite(retryAfterMs) ? retryAfterMs : 0
    // A bad query or a missing publication must not disable unrelated searches.
    if ((status === 400 || status === 404 || status === 422) && retry <= 0) return

    const throttled = status === 403 || status === 429 || status === 503
    const base = this.cooldownMs ?? (throttled ? 120_000 : 10_000)
    this.backoffMs = Math.max(base, Math.min(this.backoffMs * 2, 3_600_000))
    this.blockedUntil = this.now() + Math.max(this.backoffMs, retry)
  }
}
