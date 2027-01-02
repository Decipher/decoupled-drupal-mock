/**
 * The requests a build sends to the Drupal it records. It owns `fetch`: every request goes through `send`, and nothing
 * else in the crawl calls `fetch`. It counts and measures what it sends, and holds the build's token. It renews that token on a 401 and sends a request again on a 429 or a 503. It decides nothing else
 * about an answer.
 */

import { isPublic } from 'decoupled-drupal-mock'
import { hold, responseOf } from './answers.ts'
import type { HeldAnswer } from './answers.ts'
import { createBounds, redirectOf } from './bounds.ts'
import { startDeadline, TIMEOUT_MS } from './deadline.ts'
import { nameOf, SiteError, StopError, TokenRefusedError } from './errors.ts'
import { createGate, methodOf, READS } from './gate.ts'
import type { GateOptions, Outgoing, SendOptions } from './gate.ts'
import { createLedger, familyOf, requestName } from './ledger.ts'
import type { Ledger, LedgerEntry } from './ledger.ts'
import { createMeter } from './meter.ts'
import type { Meter } from './meter.ts'
import { createPace } from './pace.ts'
import type { PaceOptions } from './pace.ts'
import { createRules } from './rules.ts'
import type { Rules, StopRules } from './rules.ts'
import { createBuildToken } from './token.ts'
import type { BuildAccess } from './token.ts'

/**
 * What a client may send. `read-only` sends GET and HEAD, and its own request for the build's token. `authoring` sends
 * anything, for a build that signs accounts in and writes. A read-only client also stays on the site: it sends no
 * request to another host but the one for its token, and follows no redirect to one.
 */
export type ClientMode = 'read-only' | 'authoring'

/** How a config spares the site. */
export interface Politeness extends Pick<PaceOptions, 'delayMs'>, StopRules {
  /** How long a request may take until its answer is read whole, in milliseconds. A minute by default. */
  timeoutMs?: number | undefined
  /** Paths never asked for, each with everything below it, under any language's prefix. */
  skipPaths?: string[] | undefined
  /** What the client calls itself. Node's own name by default. */
  userAgent?: string | undefined
  /** Whether a read-only client asks for each URL once, and answers a repeat from what it got. */
  askOnce?: boolean | undefined
}

export interface ClientOptions extends PaceOptions, Politeness {
  mode: ClientMode
  /** The URL prefixes of the site's languages, for `skipPaths`. */
  prefixes?: string[] | undefined
  /** Where the build's token comes from. Without it the client reads as a visitor. */
  access?: BuildAccess | undefined
}

/** An answer as the crawl reads it: the headers kept, and the body parsed where it is JSON. */
export interface SiteAnswer {
  status: number
  headers: Record<string, string>
  body: unknown
}

/** The status of a request that was left out, as the config skips it. No site answers with it. */
export const SKIPPED = 0

export type { SendOptions }

export interface SiteClient {
  /**
   * Sends a request to a full URL. Every other method here sends through it. One the config skips is not sent, and gets
   * an answer with the status `SKIPPED` and no body.
   */
  send: (url: string, init?: RequestInit, options?: SendOptions) => Promise<Response>
  /** Sends a request to a path on the site, put after the base URL as it is. */
  request: (path: string, init?: RequestInit, options?: SendOptions) => Promise<Response>
  /** Reads a path on the site, with or without its leading slash. `keep` names the headers kept beyond the content type. */
  get: (path: string, headers?: Record<string, string>, keep?: string[], options?: SendOptions) => Promise<SiteAnswer>
  /** Asks for the build's token, where the client has credentials. Every request `authorized` is for comes after it. */
  requestToken: () => Promise<void>
  /** The headers of a request the build sends as itself. None without a token. */
  authorized: () => Record<string, string>
  /** How many seconds the token in use was given for, where the site said. */
  tokenLifetime: () => number | undefined
  /** What was sent so far, by method and path family. A request that was refused is not in it. */
  ledger: () => LedgerEntry[]
  /** What was left out so far, as the config skips it. */
  skipped: () => LedgerEntry[]
  /** Leaves out every path on the site that a test says yes to, beside the ones the config names. */
  leaveOut: (test: (path: string) => boolean) => void
  /** Adds URL prefixes of the site's languages, for `skipPaths`. */
  addPrefixes: (prefixes: string[]) => void
  /** Whether a repeated GET is answered from this run. */
  asksOnce: boolean
  /** What the requests cost so far, in lines to print. */
  summary: () => string[]
}

const RENEWED = 'A new token was refused too. Check the consumer, its user and its scope on the site, and record again.'
const GIVEN = 'The token was given to the recording, which cannot renew it. Give one that outlasts the recording, or a client id and secret to ask with, and record again.'

/** A request that got no answer, or lost it half way, with the cause Node keeps apart from its message. */
const unanswered = (request: string, err: unknown): SiteError => {
  const { message, cause } = err as Error & { cause?: { code?: string } }
  return new SiteError(`${request}: ${message}${cause?.code ? ` (${cause.code})` : ''}`)
}

/** An answer's body as JSON. The error leaves the body out, which Node's own quotes. */
const parsed = (text: string, request: string): unknown => {
  try {
    return JSON.parse(text) as unknown
  } catch {
    throw new SiteError(`${request} answered with a body that is not the JSON it says it is.`)
  }
}

/** Why the site refused a token, which Simple OAuth says in the header of a 401. */
const reasonOf = (answer: Response): string | undefined => /\berror_description="([^"]+)"/.exec(answer.headers.get('www-authenticate') ?? '')?.[1]

/** Counts and measures the requests of a client. */
interface Books { ledger: Ledger, meter: Meter }

/** Whether a request carries nobody's credentials. */
const isVisitor = (init: RequestInit | undefined): boolean => {
  const headers = new Headers(init?.headers)
  return !headers.has('authorization') && !headers.has('cookie')
}

const familyIn = (base: string, { method, url, options }: Outgoing): string => `${method} ${familyOf(base, url, options.files)}`
const nameIn = (base: string, { method, url, options }: Outgoing): string => requestName(base, method, url, options.files)

/**
 * Makes what sends a request in its turn. This is the one place a request leaves from.
 *
 * @param base - The site's URL.
 * @param options - How the site is spared.
 * @param books - What each request is counted in.
 */
const createDispatch = (base: string, { mode, delayMs, sleep, now = Date.now, timeoutMs = TIMEOUT_MS, userAgent, ...stops }: ClientOptions, { ledger, meter }: Books): GateOptions['dispatch'] => {
  const rules = createRules(stops)
  const pace = createPace({ delayMs, sleep, now }, { next: rules.next, waited: meter.waited })
  /** A visitor's GET that was answered, to check the site with. One no cache may keep is taken over one it may. */
  let proof: { request: Outgoing, uncached: boolean } | undefined

  /** Sends a request once and measures it. */
  const exchange = async (request: Outgoing, went: Rules['went'], held?: (answer: HeldAnswer) => void): Promise<Response> => {
    const { method, url, init } = request
    const family = familyIn(base, request)
    const headers = new Headers(init?.headers)
    if (userAgent) headers.set('user-agent', userAgent)
    ledger.count(method, url, request.options.files)
    const started = now()
    const over = (status: number | undefined, bytes: number): void => {
      const ms = now() - started
      meter.took({ family, ms, bytes, status })
      went(family, status, ms)
    }
    const deadline = startDeadline(timeoutMs)
    const lost = (Failure: typeof SiteError) => (err: unknown): never => {
      deadline.met()
      over(undefined, 0)
      // The token's own request says nothing of the route it was asked for.
      throw Object.assign(new Failure(unanswered(nameIn(base, request), err).message), deadline.signal.aborted && !request.own ? { timedOut: true } : {})
    }
    const answer = await fetch(url, { ...init, headers, signal: deadline.signal }).catch(lost(SiteError))
    if (mode === 'authoring') {
      over(answer.status, 0)
      return answer
    }
    // Read whole, so its size and time are known. Half an answer stops the build, as it would pass for a whole one.
    const whole = await hold(answer).catch(lost(StopError))
    deadline.met()
    over(whole.status, whole.body.byteLength)
    held?.(whole)
    return responseOf(whole)
  }

  const inTurn = (request: Outgoing, send: () => Promise<Response>): Promise<Response> => pace({
    name: nameIn(base, request), family: familyIn(base, request), repeatable: request.own || READS.has(request.method), keepUnavailable: request.options.keepUnavailable,
  }, send)

  /** Asks the site again for what it answered before, to tell broken routes from a site in trouble. */
  const check = async (): Promise<void> => {
    if (!proof) return rules.checked(undefined, undefined)
    const { request } = proof
    meter.checked()
    const answer = await inTurn({ ...request, options: { files: request.options.files, keepUnavailable: true } }, () => exchange(request, rules.checked))
    await answer.body?.cancel()
  }

  return async (request, held) => {
    try {
      const answer = await inTurn(request, () => exchange(request, (family, status, ms) => rules.went(family, status, ms, request.options.probe), held))
      const control = answer.headers.get('cache-control')
      const uncached = !!control && !isPublic(control)
      if (answer.ok && request.method === 'GET' && !proof?.uncached && (!proof || uncached) && isVisitor(request.init)) proof = { request, uncached }
      return answer
    } finally {
      if (rules.inDoubt()) await check()
    }
  }
}

/**
 * The client for one site.
 *
 * @param base - The site's URL, with no trailing slash.
 * @param options - What it may send, as whom it reads and how it spares the site.
 */
export const createClient = (base: string, options: ClientOptions): SiteClient => {
  const { mode, access, prefixes, skipPaths, askOnce } = options
  const readOnly = mode === 'read-only'
  const asksOnce = readOnly && !!askOnce
  const books = { ledger: createLedger(base), meter: createMeter() }
  const skipped = createLedger(base)
  const bounds = createBounds(base, skipPaths, prefixes)
  // A redirect can repeat a POST elsewhere, so a read-only client follows none from the token URL.
  const token = createBuildToken(access, (url, init) => leave(url, readOnly ? { ...init, redirect: 'manual' } : init, {}, true))
  const leave = createGate({ readOnly, asksOnce, base, bounds, skipped, repeated: books.meter.repeated, asBuild: token.carriedBy, dispatch: createDispatch(base, options, books) })

  const send: SiteClient['send'] = async (url, init, options) => {
    if (!token.carriedBy(init)) return leave(url, init, options)
    const answer = await leave(url, token.current(init), options)
    if (answer.status !== 401) return answer
    await answer.body?.cancel()
    const refused = (advice: string, by: Response): TokenRefusedError => new TokenRefusedError(nameOf(methodOf(init), url), advice, undefined, reasonOf(by))
    if (!token.renewable) throw refused(GIVEN, answer)
    await token.request()
    const again = await leave(url, token.current(init), options)
    if (again.status === 401) throw refused(RENEWED, again)
    return again
  }

  const request: SiteClient['request'] = (path, init, options) => send(`${base}${path}`, init, options)

  const get: SiteClient['get'] = async (path, headers = {}, keep = [], options) => {
    const url = path.startsWith('/') ? `${base}${path}` : `${base}/${path}`
    const response = await send(url, { headers: { accept: 'application/vnd.api+json, application/json;q=0.9, */*;q=0.8', ...headers } }, options)
    const text = await response.text().catch((err: unknown) => { throw unanswered(nameOf('GET', url), err) })
    const type = response.headers.get('content-type') || ''
    const body = type.includes('json') ? parsed(text, nameOf('GET', url)) : text
    const kept = Object.fromEntries(keep.flatMap((name) => { const value = response.headers.get(name); return value === null ? [] : [[name, value]] }))
    // Only a redirect to another host comes this far, and it says nothing without where it leads.
    const away = readOnly ? redirectOf(response, url) : undefined
    return { status: response.status, headers: { 'content-type': type.split(';')[0]!.trim(), ...kept, ...(away ? { location: away } : {}) }, body }
  }

  return { send, request, get, requestToken: token.request, authorized: token.authorized, tokenLifetime: token.lifetime, ledger: books.ledger.entries, skipped: skipped.entries, leaveOut: bounds.leaveOut, addPrefixes: bounds.addPrefixes, asksOnce, summary: books.meter.lines }
}
