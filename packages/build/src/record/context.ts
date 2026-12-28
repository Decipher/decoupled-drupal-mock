/**
 * What the parts of a recording share: the options, the way to the site, the files being written, and what has been read
 * so far. It owns the first requests of a build, for its token and the cache headers. Each part takes the context as an
 * argument, and nothing is kept in a module.
 */

import type { Access, Manifest, Recorded, Resource, TypeFilters } from 'decoupled-drupal-mock'
import { relinker } from 'decoupled-drupal-mock'
import { createClient } from '../site/client.ts'
import type { ClientOptions, SiteClient } from '../site/client.ts'
import { createSnapshot } from '../write/snapshot.ts'
import type { SnapshotWriter } from '../write/snapshot.ts'
import { readCachePairs } from './cache.ts'
import type { Exclusion } from './exclude.ts'
import { indexOrder, indexPath } from './indexes.ts'
import type { IndexLinks } from './indexes.ts'

/** What a recording that only reads the site takes. */
export interface RecordOptions {
  /** The Drupal to crawl, such as `http://127.0.0.1:8888`. */
  baseUrl: string
  /** Where the build is written. */
  out: string
  preset: string
  /** Langcode to URL prefix, `''` for the default language. */
  languages: Record<string, string>
  defaultLanguage: string
  drupal: Manifest['drupal']
  /** The origin written into the dump in place of the crawled one. */
  origin?: string
  /** The oracle query list: request paths with their query strings, recorded with Drupal's answers. One after `@name ` is asked as that account. */
  oracle?: string[]
  /**
   * Credentials that read everything, for the dump: a Simple OAuth client with the client credentials grant and a
   * scope that gives an administrator's roles. The anonymous crawl beside it records what a visitor may read.
   */
  auth?: { tokenUrl: string, clientId: string, clientSecret: string, scope?: string }
  /** Resource types to leave out, such as ones the site lists in its index and cannot answer. */
  skipTypes?: string[]
  /**
   * Paths to record as a visitor gets them, besides the ones the crawl finds: a route a module adds, which nothing the
   * site lists names, such as Commerce API's `/jsonapi/carts?include=order_items`.
   */
  routes?: string[]
  /** Resources the dump leaves out, such as the build's own user: a function of each resource. */
  exclude?: (resource: Resource) => boolean
  /** Where the oracle's recordings go: the evidence for the engine's tests, which a consumer has no use for. Beside the dump by default, as `<out>.oracle`. */
  oracleOut?: string
  /**
   * Reads a resource no user may read through JSON:API, such as a block whose visibility denies every request, so
   * the dump can place it in a collection and report it omitted as Drupal does. The CLI reads it through drush.
   */
  phantomData?: (type: string, uuid: string) => Promise<Record<string, unknown> | undefined>
  /**
   * How the site detects the interface language, from its `language.types` configuration, which JSON:API does not
   * serve. The CLI reads it through drush. The engine answers a signed-in account by it.
   */
  negotiation?: Manifest['negotiation']
  log?: (line: string) => void
}

/** One language of the site, as it is read. */
export interface LanguageReading {
  langcode: string
  /** The language's URL prefix with its slash, or nothing for one without. */
  lang: string
  /** The types its index links. */
  links: IndexLinks
  /** The resources of each type that has any. */
  resources: Record<string, Resource[]>
  /** Every type the administrator could list, the empty ones too, as an account may be refused one. */
  listed: Record<string, Resource[]>
  /** What Drupal reported as omitted on the administrator's crawl, by collection: resources no user reads. */
  phantom: Record<string, Set<string>>
  /** What a visitor may read of each type, where it is not everything. */
  access: Record<string, Access>
  /** What Drupal answers a filter on each field, per type. A path is the same in every language, so only the default one is asked. */
  filters: Record<string, TypeFilters>
}

export interface RecordContext {
  options: RecordOptions
  client: SiteClient
  snapshot: SnapshotWriter
  log: (line: string) => void
  /** The origin written into the dump. */
  origin: string
  /** A link as a path on the crawled site, whatever host the site wrote it with. */
  pathOf: (href: string) => string
  /** The build's token, where the options have credentials. */
  token: string | undefined
  /** The headers of a request the build sends as itself. None without a token. */
  authorized: () => Record<string, string>
  /** The cache headers the site sends, which each recorded route's are kept apart from. */
  cache: Manifest['cache']
  exclusion: Exclusion
  /** Each recorded route's answer, by its key. */
  recorded: Record<string, Recorded>
  /** Every path recorded as a visitor gets it, which each account is asked for too. */
  asked: Set<string>
  /** What was read of each language, by its langcode. */
  languages: Record<string, LanguageReading>
}

const PLACEHOLDER = 'https://drupal.invalid'

/**
 * Gives a link as a path on the site, whatever host the site wrote it with.
 *
 * @param base - The site's URL, with no trailing slash.
 */
export const pathsOn = (base: string): RecordContext['pathOf'] => {
  const basePath = new URL(base).pathname.replace(/\/+$/, '')
  return (href) => {
    const url = new URL(href, `${base}/`)
    return `${basePath && url.pathname.startsWith(basePath) ? url.pathname.slice(basePath.length) : url.pathname}${url.search}`
  }
}

/** The token the build reads everything with. */
const requestToken = async (client: SiteClient, auth: NonNullable<RecordOptions['auth']>): Promise<string> => {
  const response = await client.send(auth.tokenUrl, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'client_credentials', client_id: auth.clientId, client_secret: auth.clientSecret, ...(auth.scope ? { scope: auth.scope } : {}) }) })
  const granted = await response.json() as { access_token?: string, error?: string, error_description?: string }
  if (!granted.access_token) throw new Error(`The token request failed: ${granted.error_description || granted.error || response.status}.`)
  return granted.access_token
}

/**
 * Starts a recording: clears what an earlier build left, then asks the site for a token and for its cache headers.
 *
 * @param options - What to record, and where from.
 * @param setup - What its client may send.
 */
export const createContext = async (options: RecordOptions, setup: Pick<ClientOptions, 'mode'>): Promise<RecordContext> => {
  const base = options.baseUrl.replace(/\/+$/, '')
  const origin = (options.origin || PLACEHOLDER).replace(/\/+$/, '')
  const pathOf = pathsOn(base)
  const client = createClient(base, { ...setup, tokenUrl: options.auth?.tokenUrl })
  // Every form the origin is written in, as a link or encoded in a query value.
  const snapshot = createSnapshot({ out: options.out, oracleOut: options.oracleOut, relink: relinker(base, origin) })
  const token = options.auth ? await requestToken(client, options.auth) : undefined
  return {
    options,
    client,
    snapshot,
    log: options.log || ((line: string) => console.log(line)),
    origin,
    pathOf,
    token,
    authorized: () => (token ? { authorization: `Bearer ${token}` } : {}),
    // The first index the crawl reads.
    cache: await readCachePairs(client, indexPath(indexOrder(options.languages)[0]![1])),
    exclusion: { exclude: options.exclude, ids: new Set() },
    recorded: {},
    asked: new Set(),
    languages: {},
  }
}
