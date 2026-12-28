/**
 * The requests a build sends to the Drupal it records. It owns `fetch`: every request goes through `send`, and nothing
 * else in the crawl calls `fetch`. It refuses what its mode does not allow, and counts what it sends. It reads answers
 * and decides nothing about them.
 */

import { nameOf, ReadOnlyError, StopError } from './errors.ts'
import { createLedger } from './ledger.ts'
import type { LedgerEntry } from './ledger.ts'

/**
 * What a client may send. `read-only` sends GET and HEAD, and a POST to the token URL. `authoring` sends anything, for a
 * build that signs accounts in and writes.
 */
export type ClientMode = 'read-only' | 'authoring'

export interface ClientOptions {
  mode: ClientMode
  /** The one URL a read-only client may POST to. It must match in full. */
  tokenUrl?: string | undefined
}

/** An answer as the crawl reads it: the headers kept, and the body parsed where it is JSON. */
export interface SiteAnswer {
  status: number
  headers: Record<string, string>
  body: unknown
}

export interface SiteClient {
  /** Sends a request to a full URL, such as the token endpoint a config names. Every other method here sends through it. */
  send: (url: string, init?: RequestInit) => Promise<Response>
  /** Sends a request to a path on the site, put after the base URL as it is. */
  request: (path: string, init?: RequestInit) => Promise<Response>
  /** Reads a path on the site, with or without its leading slash. `keep` names the headers kept beyond the content type. */
  get: (path: string, headers?: Record<string, string>, keep?: string[]) => Promise<SiteAnswer>
  /** What was sent so far, by method and path family. A request that was refused is not in it. */
  ledger: () => LedgerEntry[]
}

const READS = new Set(['GET', 'HEAD'])

/**
 * The client for one site.
 *
 * @param base - The site's URL, with no trailing slash.
 * @param options - What it may send.
 */
export const createClient = (base: string, { mode, tokenUrl }: ClientOptions): SiteClient => {
  const ledger = createLedger(base)

  /** Stops a request the mode does not allow. */
  const guard = (method: string, url: string): void => {
    if (mode === 'authoring' || READS.has(method) || (method === 'POST' && url === tokenUrl)) return
    throw new ReadOnlyError(`${nameOf(method, url)} was refused before it was sent: this recording only reads the site.`)
  }

  // The one place a request leaves from.
  const send: SiteClient['send'] = async (url, init) => {
    const method = (init?.method ?? 'GET').toUpperCase()
    guard(method, url)
    ledger.count(method, url)
    return fetch(url, init)
  }

  const request: SiteClient['request'] = (path, init) => send(`${base}${path}`, init)

  const get: SiteClient['get'] = async (path, headers = {}, keep = []) => {
    const url = path.startsWith('/') ? `${base}${path}` : `${base}/${path}`
    const response = await send(url, { headers: { accept: 'application/vnd.api+json, application/json;q=0.9, */*;q=0.8', ...headers } }).catch((err: unknown) => { throw err instanceof StopError ? err : new Error(`GET ${url}: ${(err as Error).message}`) })
    const text = await response.text()
    const type = response.headers.get('content-type') || ''
    const body: unknown = type.includes('json') ? JSON.parse(text) : text
    const kept = Object.fromEntries(keep.flatMap((name) => { const value = response.headers.get(name); return value === null ? [] : [[name, value]] }))
    return { status: response.status, headers: { 'content-type': type.split(';')[0]!.trim(), ...kept }, body }
  }

  return { send, request, get, ledger: ledger.entries }
}
