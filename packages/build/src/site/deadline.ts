/**
 * The time a request gets in all, from when it leaves until its answer is read whole. It sends nothing, and does not
 * decide what a request that ran out of it means.
 */

/** How long a request may take where nothing else is set, in milliseconds. */
export const TIMEOUT_MS = 60_000

/** The longest a timer can be set for. A longer one would go off at once. */
const LONGEST = 2 ** 31 - 1

export interface Deadline {
  /** Ends the request once its time is up, with an error that says so. */
  signal: AbortSignal
  /** Lets the time go by, once the answer is read. */
  met: () => void
}

/**
 * Starts the time of one request.
 *
 * @param ms - How long it gets, in milliseconds.
 */
export const startDeadline = (ms: number): Deadline => {
  const over = new AbortController()
  const timer = setTimeout(() => { over.abort(new Error(`no whole answer after ${ms} ms, which is what \`politeness.timeoutMs\` gives a request`)) }, Math.min(ms, LONGEST))
  // A request nobody waits for any more keeps no command running.
  timer.unref()
  return { signal: over.signal, met: () => { clearTimeout(timer) } }
}
