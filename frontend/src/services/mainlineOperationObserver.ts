/**
 * The bounded observation of a background operation.
 *
 * Contract: FAMS mainline integration contract v1.1 section 4 (运行必须显式点击…观察最长120秒、
 * 单请求10秒，离页Abort并停止timer) and the R1 addendum.
 *
 * The observer is the one place that knows how a running operation is watched. It is not a
 * task platform: it reads the state of an operation that already exists, and it stops.
 *
 * Its rules:
 *  - every terminal state ends the observation: completed, succeeded, partial, failed,
 *    cancelled, blocked and expired. A partial keeps its own part and its own reason and is
 *    never reported as a complete success;
 *  - one read is bounded by ten seconds and the whole observation by two minutes. The wait
 *    between two reads never crosses the remaining deadline;
 *  - the read is really aborted. A timeout or a cancellation stops the underlying request
 *    instead of only ignoring its answer;
 *  - the same operation and scope is observed once. A second caller joins the running
 *    observation instead of starting a second one;
 *  - leaving the page, switching the mode or a read error stops the observation and clears
 *    the timer.
 */

export const TERMINAL_OPERATION_STATUSES: ReadonlySet<string> = new Set([
  'completed', 'succeeded', 'partial', 'failed', 'cancelled', 'blocked', 'expired',
])

export type OperationStateLike = {
  status: string
  progressPct?: number
  progressMessage?: string
  result?: Record<string, unknown>
  error?: { message?: string } | Record<string, unknown>
}

export type OperationObservation<T extends OperationStateLike> = {
  /** The last state that was read. */
  operation: T
  /** True when the observation ended before a terminal state. */
  stopped: boolean
  /** Why the observation ended early. */
  reason: string | null
}

export class OperationObservationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'OperationObservationError'
  }
}

export type OperationObserverOptions<T extends OperationStateLike> = {
  /**
   * The identity of the observation. The same operation in the same scope is observed once.
   */
  key: string
  /** Reads the state of the operation. It has to honour the signal. */
  read: (signal: AbortSignal) => Promise<T>
  /** The state the caller already has, when it already read one. */
  initial?: T
  /** Called after every successful read. */
  onProgress?: (operation: T) => void
  /** The total observation time in milliseconds. */
  totalTimeoutMs?: number
  /** The time of a single read in milliseconds. */
  readTimeoutMs?: number
  /** The delay between two reads in milliseconds. */
  pollIntervalMs?: number
  /** The signal of the caller. It stops the observation. */
  signal?: AbortSignal
}

type RegistryEntry = {
  promise: Promise<OperationObservation<OperationStateLike>>
  controller: AbortController
}

const inFlight = new Map<string, RegistryEntry>()

/** A sleep that ends early when the signal aborts. It answers false when it was aborted. */
function sleep(ms: number, signal: AbortSignal): Promise<boolean> {
  if (ms <= 0) return Promise.resolve(!signal.aborted)
  return new Promise<boolean>((resolve) => {
    const timer = window.setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve(true)
    }, ms)
    const onAbort = () => {
      window.clearTimeout(timer)
      signal.removeEventListener('abort', onAbort)
      resolve(false)
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function runObservation<T extends OperationStateLike>(
  options: OperationObserverOptions<T>,
  controller: AbortController,
): Promise<OperationObservation<T>> {
  const totalTimeoutMs = options.totalTimeoutMs ?? 120_000
  const readTimeoutMs = options.readTimeoutMs ?? 10_000
  const pollIntervalMs = options.pollIntervalMs ?? 2_000
  const startedAt = Date.now()
  let current = options.initial

  while (true) {
    if (current && TERMINAL_OPERATION_STATUSES.has(current.status)) {
      return { operation: current, stopped: false, reason: null }
    }
    const remaining = totalTimeoutMs - (Date.now() - startedAt)
    if (remaining <= 0) {
      return {
        operation: (current ?? { status: 'unknown' }) as T,
        stopped: true,
        reason: `观察已停止：超过 ${Math.round(totalTimeoutMs / 1000)} 秒的总上限，任务仍在后台运行，请在任务中心查看。`,
      }
    }

    const readController = new AbortController()
    const onAbort = () => readController.abort()
    controller.signal.addEventListener('abort', onAbort, { once: true })
    const readTimer = window.setTimeout(() => readController.abort(), Math.min(readTimeoutMs, remaining))
    try {
      current = await options.read(readController.signal)
    } catch (error) {
      if (controller.signal.aborted) {
        return {
          operation: (current ?? { status: 'unknown' }) as T,
          stopped: true,
          reason: '观察已取消；任务本身没有被取消。',
        }
      }
      return {
        operation: (current ?? { status: 'unknown' }) as T,
        stopped: true,
        reason: `观察已停止：读取任务状态失败（${errorMessage(error)}）。已有结果保留，请在任务中心查看。`,
      }
    } finally {
      window.clearTimeout(readTimer)
      controller.signal.removeEventListener('abort', onAbort)
    }

    options.onProgress?.(current)

    if (TERMINAL_OPERATION_STATUSES.has(current.status)) {
      return { operation: current, stopped: false, reason: null }
    }

    const wait = Math.min(pollIntervalMs, Math.max(0, totalTimeoutMs - (Date.now() - startedAt)))
    const slept = await sleep(wait, controller.signal)
    if (!slept) {
      return {
        operation: current,
        stopped: true,
        reason: '观察已取消；任务本身没有被取消。',
      }
    }
  }
}

/**
 * Starts or joins the observation of an operation.
 *
 * The returned promise never rejects for a business reason: a failure is reported as a
 * stopped observation with a reason, so the caller can keep the last valid result.
 */
export function observeOperation<T extends OperationStateLike>(
  options: OperationObserverOptions<T>,
): { promise: Promise<OperationObservation<T>>; cancel: () => void } {
  const existing = inFlight.get(options.key)
  if (existing) {
    return {
      promise: existing.promise as Promise<OperationObservation<T>>,
      // A joined observation is not cancelled by the joining caller; the first caller owns it.
      cancel: () => undefined,
    }
  }
  const controller = new AbortController()
  const onAbort = () => controller.abort()
  options.signal?.addEventListener('abort', onAbort, { once: true })
  const promise = runObservation(options, controller)
    .catch((error: unknown) => ({
      operation: (options.initial ?? { status: 'unknown' }) as T,
      stopped: true,
      reason: `观察失败：${errorMessage(error)}`,
    }))
    .finally(() => {
      inFlight.delete(options.key)
      options.signal?.removeEventListener('abort', onAbort)
    })
  inFlight.set(options.key, { promise: promise as Promise<OperationObservation<OperationStateLike>>, controller })
  return {
    promise,
    cancel: () => controller.abort(),
  }
}

/** The number of observations that are currently running. */
export function runningOperationCount(): number {
  return inFlight.size
}
