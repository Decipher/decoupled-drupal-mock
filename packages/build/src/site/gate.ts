/**
 * What a request passes before it leaves: the mode of the client, the bounds of the site and the answers this run has
 * already. It follows a redirect of a read-only client step by step, so each step passes here too. It sends nothing
 * itself. The client gives it the function that does.
 */

import { answerKey, responseOf } from './answers.ts'
import type { HeldAnswer } from './answers.ts'
import { redirectOf } from './bounds.ts'
import type { Bounds } from './bounds.ts'
import { nameOf, OffSiteError, ReadOnlyError, SiteError } from './errors.ts'
import { requestName } from './ledger.ts'
import type { Ledger } from './ledger.ts'

export interface SendOptions {
  /** Takes a 503 that stays for the answer, after fewer tries, where the build would stop at it. */
  keepUnavailable?: boolean
  /**
   * Whether the request tries something the site may well fail at. A 5xx then still has the site checked, and does not
   * count towards the most failures in a row that a client goes on past.
   */
  probe?: boolean
  /** Holds no copy of the answer for a repeat. For a file, which may be large and is asked for once. */
  forget?: boolean
  /** The folder the site has its public files in, for a request for one. No count and no error names the file. */
  files?: string | undefined
}

/** A request on its way out. */
export interface Outgoing {
  method: string
  url: string
  init: RequestInit | undefined
  options: SendOptions
  /** Whether it is the client's own request for the build's token. */
  own: boolean
}

export interface GateOptions {
  readOnly: boolean
  /** Whether a repeated GET is answered from this run. */
  asksOnce: boolean
  /** The site's URL. */
  base: string
  bounds: Bounds
  /** Counts what was left out. */
  skipped: Ledger
  /** Told of each request answered from this run. */
  repeated: () => void
  /** Whether a request carries the build's token. */
  asBuild: (init: RequestInit | undefined) => boolean
  /** Sends a request in its turn. `held` is given the answer whole, where the client reads it. */
  dispatch: (request: Outgoing, held: (answer: HeldAnswer) => void) => Promise<Response>
}

export const READS = new Set(['GET', 'HEAD'])
/** How often one request may be redirected, as `fetch` has it. */
const HOPS = 20

export const methodOf = (init: RequestInit | undefined): string => (init?.method ?? 'GET').toUpperCase()

/** Sends a request, if it may leave, and gives the answer the client goes on with. */
export type Gate = (url: string, init: RequestInit | undefined, options?: SendOptions, own?: boolean) => Promise<Response>

/**
 * Makes the gate of one client.
 *
 * @param options - What it lets through, and what sends the rest.
 */
export const createGate = ({ readOnly, asksOnce, base, bounds, skipped, repeated, asBuild, dispatch }: GateOptions): Gate => {
  /** Each answer of this run that a repeat is given. */
  const answers = new Map<string, HeldAnswer>()

  /**
   * Stops a request the mode does not allow. The one POST a read-only client sends is its own token request. A POST to
   * that URL from anywhere else is refused, as it could sign an account in with its password.
   */
  const guard = (method: string, url: string): void => {
    if (!READS.has(method)) throw new ReadOnlyError(`${nameOf(method, url)} was refused before it was sent: this recording only reads the site.`)
    if (!bounds.onSite(url)) throw new OffSiteError(`A ${method} to ${new URL(url).origin} was refused before it was sent: this recording only reads ${new URL(base).origin}.`)
  }

  // A refused request waits for nothing, and neither does one that is not sent.
  const ask = async (request: Outgoing): Promise<Response> => {
    const { method, url, init, options, own } = request
    if (readOnly && !own) guard(method, url)
    if (!own && bounds.skips(url)) {
      skipped.count(method, url, options.files)
      return Response.error()
    }
    const byBuild = asBuild(init)
    const key = asksOnce && method === 'GET' ? answerKey(url, init, byBuild) : undefined
    const known = key && answers.get(key)
    if (known) {
      repeated()
      return responseOf(known)
    }
    let last: HeldAnswer | undefined
    const answer = await dispatch(request, (whole) => { last = whole })
    // A refused token is renewed, and the same request sent again.
    if (key && last && !options.forget && !(byBuild && answer.status === 401)) answers.set(key, last)
    return answer
  }

  return async (url, init, options = {}, own = false) => {
    const method = methodOf(init)
    if (!readOnly || init?.redirect === 'manual') return ask({ method, url, init, options, own })
    const asked = new Set<string>()
    for (let at = url; ;) {
      asked.add(at)
      const answer = await ask({ method, url: at, init: { ...init, redirect: 'manual' }, options, own })
      const next = redirectOf(answer, at)
      // One that leads to another host is the answer.
      if (!next || !bounds.onSite(next)) return answer
      if (asked.has(next) || asked.size > HOPS) throw new SiteError(`${requestName(base, method, url, options.files)} is redirected without end.`)
      at = next
    }
  }
}
