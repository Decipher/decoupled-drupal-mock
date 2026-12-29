/**
 * How a client spares the site: the delay between requests, and the waits before one is sent again after a 429 or a 503.
 * It sends nothing itself. The client gives it the function that does.
 */

import { SiteBusyError } from './errors.ts'

/** How often a request is sent in all before the build stops. */
const TRIES = 7
/** How often a request is sent when its caller takes a 503 that stays for the answer. */
const TRIES_KEPT = 3
/** The wait after the first try. It doubles after each. */
const FIRST_WAIT = 500
/** The longest wait the client picks itself. */
const LONGEST_WAIT = 10_000
/** The longest `Retry-After` the client waits for. A site that asks for more stops the build. */
const LONGEST_ASKED = 300_000

/**
 * Whether an answer asks for the request again.
 *
 * @param status - The answer's status.
 * @param repeatable - Whether sending the request twice does no harm. A 429 says that nothing was done. A 503 does not,
 *   so a write that got one is not repeated.
 */
const asksAgain = (status: number, repeatable: boolean): boolean => status === 429 || (status === 503 && repeatable)

/**
 * What a `Retry-After` header asks for, in milliseconds. It holds seconds or an HTTP date.
 *
 * @param header - The header, where the site sent one.
 * @param now - The time, in milliseconds.
 * @returns The wait, which is 0 for a date in the past and for a header that says nothing.
 */
const askedWait = (header: string | null, now: number): number => {
  if (!header) return 0
  if (/^\d+$/.test(header)) return Number(header) * 1000
  return Math.max(0, (Date.parse(header) || 0) - now)
}

/**
 * How long to wait before a request is sent again: what the site asks for, and never less than the client's own wait. So
 * a site whose clock is behind, and whose date is past already, is not asked again at once.
 *
 * @param tries - How often the request was sent so far.
 * @param asked - What the site asked for, in milliseconds.
 */
const waitAfter = (tries: number, asked: number): number => Math.max(asked, Math.min(FIRST_WAIT * 2 ** (tries - 1), LONGEST_WAIT))

/** The error of a site that stays busy. */
const busy = (request: string, status: number, tries: number, asked: number): SiteBusyError => {
  const advice = status === 429 ? 'Set a longer `politeness.delayMs`, and record again.' : 'Record again once the site is available.'
  return new SiteBusyError(asked > LONGEST_ASKED
    ? `${request} answered ${status} and asked for a wait of ${Math.ceil(asked / 1000)} seconds, more than the ${LONGEST_ASKED / 1000} the recording gives it. ${advice}`
    : `${request} was sent ${tries} times and still answered ${status}. ${advice}`)
}

export interface PaceOptions {
  /** The wait before each request but the first, in milliseconds. None by default. */
  delayMs?: number | undefined
  /** Waits a number of milliseconds. A test gives its own, so it need not wait. */
  sleep?: ((ms: number) => Promise<void>) | undefined
  /** Gives the time in milliseconds, which a `Retry-After` date is held against. */
  now?: (() => number) | undefined
}

/** What the pace depends on of a request. */
export interface Paced {
  /** The request as an error names it. */
  name: string
  /** Its method and path family. */
  family: string
  /** Whether sending it twice does no harm. */
  repeatable: boolean
  /** Whether a 503 that stays is the answer, and not a failure. */
  keepUnavailable: boolean | undefined
}

/** What the pace tells of, as it goes. */
export interface PaceWatch {
  /** Called before a request is waited for and sent, each time it is. It may throw, and then nothing is sent. */
  next?: ((family: string) => void) | undefined
  /** Called after each wait, with whether it was for sending a request again. */
  waited?: ((ms: number, again: boolean) => void) | undefined
}

/** Sends a request in its turn, by a function that sends it once, and gives the answer the client goes on with. */
export type Pace = (request: Paced, send: () => Promise<Response>) => Promise<Response>

const pause = (ms: number): Promise<void> => new Promise((done) => { setTimeout(done, ms) })

/**
 * Keeps the pace of one client.
 *
 * @param options - The delay, and what a test replaces.
 * @param watch - What is told of each request and each wait.
 */
export const createPace = ({ delayMs = 0, sleep = pause, now = Date.now }: PaceOptions, watch: PaceWatch = {}): Pace => {
  let first = true
  return async ({ name, family, repeatable, keepUnavailable }, send) => {
    let wait = first ? 0 : delayMs
    first = false
    for (let tries = 1; ; tries++) {
      watch.next?.(family)
      if (wait) {
        await sleep(wait)
        watch.waited?.(wait, tries > 1)
      }
      const answer = await send()
      const { status } = answer
      if (!asksAgain(status, repeatable)) return answer
      const kept = keepUnavailable && status === 503
      const asked = askedWait(answer.headers.get('retry-after'), now())
      const isLast = tries >= (kept ? TRIES_KEPT : TRIES)
      // A site that asks for a long pause is not sent the next request either, so no answer is kept then.
      if (asked > LONGEST_ASKED || (isLast && !kept)) throw busy(name, status, tries, asked)
      if (isLast) return answer
      await answer.body?.cancel()
      wait = Math.max(delayMs, waitAfter(tries, asked))
    }
  }
}
