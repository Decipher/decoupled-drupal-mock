/**
 * The requests a build sends to the Drupal it records. It owns `fetch`: every request goes through `send`, and nothing
 * else in the crawl calls `fetch`. It refuses what its mode does not allow, counts what it sends and holds the build's
 * token. It renews that token on a 401 and sends a request again on a 429 or a 503. It decides nothing else about an
 * answer.
 */

import { nameOf, ReadOnlyError, SiteError, TokenRefusedError } from './errors.ts'
import { createLedger } from './ledger.ts'
import type { LedgerEntry } from './ledger.ts'
import { createPace } from './pace.ts'
import type { PaceOptions } from './pace.ts'
import { createBuildToken } from './token.ts'
import type { BuildAccess } from './token.ts'

/**
 * What a client may send. `read-only` sends GET and HEAD, and its own request for the build's token. `authoring` sends
 * anything, for a build that signs accounts in and writes.
 */
export type ClientMode = 'read-only' | 'authoring'

export interface ClientOptions extends PaceOptions {
  mode: ClientMode
  /** Where the build's token comes from. Without it the client reads as a visitor. */
  access?: BuildAccess | undefined
}

/** An answer as the crawl reads it: the headers kept, and the body parsed where it is JSON. */
export interface SiteAnswer {
  status: number
  headers: Record<string, string>
  body: unknown
}

export interface SendOptions {
  /** Takes a 503 that stays for the answer, after fewer tries, where the build would stop at it. */
  keepUnavailable?: boolean
}

export interface SiteClient {
  /** Sends a request to a full URL, such as the token endpoint a config names. Every other method here sends through it. */
  send: (url: string, init?: RequestInit, options?: SendOptions) => Promise<Response>
  /** Sends a request to a path on the site, put after the base URL as it is. */
  request: (path: string, init?: RequestInit) => Promise<Response>
  /** Reads a path on the site, with or without its leading slash. `keep` names the headers kept beyond the content type. */
  get: (path: string, headers?: Record<string, string>, keep?: string[], options?: SendOptions) => Promise<SiteAnswer>
  /** Asks for the build's token, where the client has credentials. Every request `authorized` is for comes after it. */
  requestToken: () => Promise<void>
  /** The headers of a request the build sends as itself. None without a token. */
  authorized: () => Record<string, string>
  /** What was sent so far, by method and path family. A request that was refused is not in it. */
  ledger: () => LedgerEntry[]
}

const READS = new Set(['GET', 'HEAD'])

const RENEWED = 'A new token was refused too. Check the consumer, its user and its scope on the site, and build again.'
const GIVEN = 'The token was given to the build, which cannot renew it. Give one that outlasts the build, or a client id and secret to ask with, and build again.'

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

const methodOf = (init: RequestInit | undefined): string => (init?.method ?? 'GET').toUpperCase()

/**
 * The client for one site.
 *
 * @param base - The site's URL, with no trailing slash.
 * @param options - What it may send, as whom it reads and how long it waits.
 */
export const createClient = (base: string, { mode, access, ...paced }: ClientOptions): SiteClient => {
  const ledger = createLedger(base)
  const pace = createPace(paced)

  /**
   * Stops a request the mode does not allow. The one POST a read-only client sends is its own token request. A POST to
   * that URL from anywhere else is refused, as it could sign an account in with its password.
   */
  const guard = (method: string, url: string, own: boolean): void => {
    if (mode === 'authoring' || own || READS.has(method)) return
    throw new ReadOnlyError(`${nameOf(method, url)} was refused before it was sent: this recording only reads the site.`)
  }

  // The one place a request leaves from. A refused one waits for nothing.
  const leave = async (url: string, init: RequestInit | undefined, { keepUnavailable }: SendOptions = {}, own = false): Promise<Response> => {
    const method = methodOf(init)
    guard(method, url, own)
    return pace({ name: nameOf(method, url), repeatable: own || READS.has(method), keepUnavailable }, () => {
      ledger.count(method, url)
      return fetch(url, init).catch((err: unknown) => { throw unanswered(nameOf(method, url), err) })
    })
  }

  // A redirect can repeat a POST elsewhere, so a read-only client follows none from the token URL.
  const token = createBuildToken(access, (url, init) => leave(url, mode === 'read-only' ? { ...init, redirect: 'manual' } : init, {}, true))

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

  const request: SiteClient['request'] = (path, init) => send(`${base}${path}`, init)

  const get: SiteClient['get'] = async (path, headers = {}, keep = [], options) => {
    const url = path.startsWith('/') ? `${base}${path}` : `${base}/${path}`
    const response = await send(url, { headers: { accept: 'application/vnd.api+json, application/json;q=0.9, */*;q=0.8', ...headers } }, options)
    const text = await response.text().catch((err: unknown) => { throw unanswered(nameOf('GET', url), err) })
    const type = response.headers.get('content-type') || ''
    const body = type.includes('json') ? parsed(text, nameOf('GET', url)) : text
    const kept = Object.fromEntries(keep.flatMap((name) => { const value = response.headers.get(name); return value === null ? [] : [[name, value]] }))
    return { status: response.status, headers: { 'content-type': type.split(';')[0]!.trim(), ...kept }, body }
  }

  return { send, request, get, requestToken: token.request, authorized: token.authorized, ledger: ledger.entries }
}
