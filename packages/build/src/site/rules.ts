/**
 * When a client stops for the sake of the site: at a cap on its requests, and at the signs of a site in trouble. It
 * counts what the client tells it of. It sends nothing, and waits for nothing.
 */

import { RequestCapError, StopRuleError } from './errors.ts'

/**
 * How many times over `stopAfterErrors` may be met before a client stops at a site that still answers. Such a site
 * gives its small answers and fails the rest, or has more broken routes in a row than any that was seen.
 */
const PATIENCE = 4

/** How slow an answer has to be to count towards `stopAfterSlow`, in milliseconds, where nothing else is set. */
export const SLOW_MS = 3000

/** The rules of a config. One that is not set, or is 0, never stops a client. */
export interface StopRules {
  /** The most requests to send in all. */
  maxRequests?: number | undefined
  /** Whether to stop at the first 503, where a client waits and tries again without it. */
  stopOn503?: boolean | undefined
  /**
   * How many requests in a row may fail, by a 5xx or by no answer, before the client asks whether the site still answers.
   * It stops when the site does not.
   */
  stopAfterErrors?: number | undefined
  /** How many answers in a row may be slow before the client stops. */
  stopAfterSlow?: number | undefined
  /** How long an answer takes to count as slow, in milliseconds. */
  slowMs?: number | undefined
}

export interface Rules {
  /** Counts a request that is next. It throws in place of one past the cap. */
  next: (family: string) => void
  /**
   * Takes how a request went: its status, or nothing where no answer came. It throws when a rule says to stop. A probe that
   * the site answers with a 5xx puts the site in doubt, and is counted apart from the failures that stop a client.
   */
  went: (family: string, status: number | undefined, ms: number, probe?: boolean) => void
  /** Whether so many requests in a row have failed that the site has to be checked. It says so once for each time. */
  inDoubt: () => boolean
  /**
   * Takes how the check went, by a request that had answered before. Broken routes fail beside a site that answers it,
   * and a site in trouble does not. It throws when that fails, and when there was nothing to check with.
   */
  checked: (family: string | undefined, status: number | undefined) => void
}

/**
 * Starts counting for one client.
 *
 * @param rules - The rules.
 */
export const createRules = ({ maxRequests, stopOn503, stopAfterErrors, stopAfterSlow, slowMs = SLOW_MS }: StopRules): Rules => {
  let sent = 0
  let failed = 0
  let probed = 0
  let slow = 0
  let last = ''
  let doubt = false
  const stop = (key: string, family: string, found: string): StopRuleError => new StopRuleError(`Stopped by \`politeness.${key}\`: ${found}. The last request was ${family}, number ${sent} of this run.`)
  return {
    next: (family) => {
      if (maxRequests && sent >= maxRequests) throw new RequestCapError(`Stopped by \`politeness.maxRequests\`: ${sent} requests were sent, and the next one would be ${family}. A run that meets its cap measures the site, and leaves no snapshot.`)
      sent++
    },
    went: (family, status, ms, probe) => {
      const isProbe = !!probe && status !== undefined
      const isFailure = status === undefined || status >= 500
      if (!isFailure) failed = probed = 0
      else if (isProbe) probed++
      else failed++
      slow = ms > slowMs ? slow + 1 : 0
      if (stopOn503 && status === 503) throw stop('stopOn503', family, 'the site answered 503')
      if (stopAfterErrors && isFailure) {
        const inRow = isProbe ? probed : failed
        last = `${inRow} requests in a row failed, the last with ${status ?? 'no answer'}`
        if (!isProbe && failed >= stopAfterErrors * PATIENCE) throw stop('stopAfterErrors', family, `${last}, though the site still answers a small request`)
        if (inRow % stopAfterErrors === 0) doubt = true
      }
      if (stopAfterSlow && slow >= stopAfterSlow) throw stop('stopAfterSlow', family, `${slow} answers in a row took longer than ${slowMs} ms`)
    },
    inDoubt: () => {
      const found = doubt
      doubt = false
      return found
    },
    checked: (family, status) => {
      if (!family) throw stop('stopAfterErrors', 'one of those', `${last}, and none had answered before`)
      if (status === undefined || status >= 500) throw stop('stopAfterErrors', family, `${last}. A request that had answered before then failed too, with ${status ?? 'no answer'}`)
    },
  }
}
