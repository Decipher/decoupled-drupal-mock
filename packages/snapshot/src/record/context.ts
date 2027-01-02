/**
 * What the parts of a recording share: the options, the way to the site, the files being written, and what has been read
 * so far. It sends the first requests of a build, for its token and the cache headers. Each part takes the context as an
 * argument, and nothing is kept in a module.
 */

import type { Access, Manifest, Recorded, Resource, TypeFilters } from 'decoupled-drupal-mock'
import { relinker } from 'decoupled-drupal-mock'
import { PUBLIC_PATH } from '../public-path.ts'
import { createClient } from '../site/client.ts'
import type { ClientOptions, Politeness, SiteClient } from '../site/client.ts'
import type { IndexLinks } from '../index-links.ts'
import { DEFAULTS, NEVER_READ } from '../sanitize/defaults.ts'
import type { Findings } from '../sanitize/findings.ts'
import { createPolicy } from '../sanitize/policy.ts'
import type { SanitizeRules } from '../sanitize/policy.ts'
import type { FilesReport } from '../sanitize/report.ts'
import type { BuildAccess } from '../site/token.ts'
import { createSnapshot } from '../write/snapshot.ts'
import type { SnapshotWriter } from '../write/snapshot.ts'
import { readCachePairs } from './cache.ts'
import type { Exclusion } from './exclude.ts'
import { createFailingProbes } from './failing-probes.ts'
import type { FailingProbes } from './failing-probes.ts'
import type { GapReading } from './gaps.ts'
import type { HiddenReading } from './hidden-fields.ts'
import { indexOrder, indexPath } from './indexes.ts'
import { settleLanguages } from './languages.ts'
import type { LimitedType, TypeLimit } from './limits.ts'
import { watchOmissions } from './omissions.ts'
import type { Omissions } from './omissions.ts'
import type { PastLimits } from './past-limits.ts'
import type { Places } from './places.ts'
import type { Progress } from './progress.ts'
import type { FilesConfig } from './public-files.ts'
import { createSanitizer } from './sanitize.ts'
import type { Sanitizer } from './sanitize.ts'
import { NO_SKIPS, skippedTypes, typeSkips } from './skip-types.ts'
import type { TypeSkips } from './skip-types.ts'
import type { Tail } from './tail.ts'

/** What a recording that only reads the site takes. */
export interface RecordOptions {
  /** The Drupal to crawl, such as `http://127.0.0.1:8888`. A config names it `site`. */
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
   * scope that gives an administrator's roles, or a token as it is, which cannot be renewed. The anonymous crawl beside
   * it records what a visitor may read.
   */
  auth?: BuildAccess
  /**
   * What a snapshot keeps and replaces, over the built-in rules. The `record` command always gives it. Without it nothing
   * is sanitized, and a build of a preset ignores it.
   */
  sanitize?: SanitizeRules
  /** What a snapshot has of the public files. A build of a preset ignores it, and has the bytes of each. */
  files?: FilesConfig
  /** How the site is spared: the wait between requests, when to stop and what never to ask for. */
  politeness?: Politeness
  /**
   * Asks what a filter and a sort answer by the fields a reader cannot see, such as a visitor's by a user's `mail`. The
   * `record` command sets it, unless its config turns it off.
   */
  hiddenFields?: boolean
  /**
   * Resource types to leave out, such as ones the site lists in its index and cannot answer. A recording that only reads
   * leaves out every resource of them, wherever it is met.
   */
  skipTypes?: string[]
  /** How much of a type is read, by its name or a pattern. All of it by default. A build of a preset ignores it. */
  limits?: Record<string, TypeLimit>
  /**
   * Paths to record as a visitor gets them, besides the ones the crawl finds: a route a module adds, which nothing the
   * site lists names, such as Commerce API's `/jsonapi/carts?include=order_items`.
   */
  routes?: string[]
  /** Whether the config has no version of any module, as it can do for want of a list. */
  modulesUnknown?: boolean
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

/** The options as a config gives them. `record` learns the languages that it leaves out. */
export type GivenOptions = Omit<RecordOptions, 'languages' | 'defaultLanguage'> & Partial<Pick<RecordOptions, 'languages' | 'defaultLanguage'>>

/** What stands for the status of a page that did not come in the time a request gets. */
export const NO_ANSWER = 'no answer in time'

/** A collection that answered its first page with a 5xx, or did not answer it in time. The body can give the reason. */
export interface BrokenCollection { langcode: string, href: string, status: number | typeof NO_ANSWER, body?: unknown }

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
  /** The types that were read as far as a limit and have more. */
  limited: Record<string, LimitedType>
  /** The last page of each type's collection, as the administrator read it. */
  tails: Record<string, Tail>
  /** What Drupal reported as omitted on the administrator's crawl, by collection: resources its reader is refused. */
  phantom: Record<string, Set<string>>
  /** The copies that a visitor or an account got of those, by collection and id. */
  copies: Record<string, Map<string, Resource>>
  /** The order of each type that has some of those, as an account's list can still give one its place. */
  places: Record<string, Places>
  /** What a visitor may read of each type, where it is not everything. */
  access: Record<string, Access>
  /** What Drupal answers a filter on each field, per type. A path is the same in every language, so only the default one is asked. */
  filters: Record<string, TypeFilters>
  /** The types that no answer to a filter told whether they are configuration, as when it failed. */
  unsure?: Set<string>
  /** What Drupal answers a filter on the fields a reader cannot see, in the default language alone. */
  hidden: HiddenReading
  /** The names of the links that each resource of a type lost as a visitor does not get them, by its id. */
  lostLinks: Record<string, Record<string, string[]>>
  /** Where its lists have places of resources that the build's reader may not see, where Drupal does not name them. */
  gaps: GapReading
}

/** Requests that are only sent when a type stays in the snapshot, which is not known until each type is read. */
export interface Waiting { type: string, ask: () => Promise<void> }

export interface RecordContext {
  options: RecordOptions
  client: SiteClient
  snapshot: SnapshotWriter
  log: (line: string) => void
  /** Is told how far the recording is. None for a build of a preset. */
  progress: Progress | undefined
  /** The origin written into the dump. */
  origin: string
  /** A link as a path on the crawled site, whatever host the site wrote it with. */
  pathOf: (href: string) => string
  /** Whether the build reads with a token. The client holds the token itself. */
  hasToken: boolean
  /** The headers of a request the build sends as itself. None without a token. Ask again for each request. */
  authorized: () => Record<string, string>
  /** The cache headers the site sends, which each recorded route's are kept apart from. */
  cache: Manifest['cache']
  exclusion: Exclusion
  /** What is left out of the types that are never read and those in `skipTypes`, beside their collections. */
  skips: TypeSkips
  /** Sanitizes the recording. None for one that is written as it was read. */
  sanitizer: Sanitizer | undefined
  /** What is asked for once it is known which types are dropped. */
  waiting: Waiting[]
  /** What the site was seen to omit by name. None for a preset, whose build asks the site itself. */
  omissions: Omissions | undefined
  /** How many recorded answers were left out, as they have resources past a limit. */
  pastLimits: PastLimits
  /** What sanitizing did, once it is done. */
  findings?: Findings | undefined
  /** What became of the site's public files, once they are fetched. None for a preset. */
  files?: FilesReport | undefined
  /** The path the site serves its public files below, once each type is read. Drupal's usual one until then. */
  publicPath: string
  /** Whether this only reads the site, as `record` does, and is no build of a preset. */
  readOnly: boolean
  /** The collections that are left out as they fail. Without a list, one that fails stops the build. */
  broken: BrokenCollection[] | undefined
  /** What is known of the filters that the site fails at. None for a build of a preset, which asks them all. */
  failing: FailingProbes | undefined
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

/** What a recording's client is made with, which no config names. */
export interface ClientSetup extends Pick<ClientOptions, 'mode' | 'sleep' | 'now'> {
  /** Takes the client before it sends anything, so what it sent is known however the recording ends. */
  started?: (client: SiteClient) => void
}

/** The client a recording asks the site with. It has sent nothing yet. */
export const openClient = (options: Pick<GivenOptions, 'baseUrl' | 'politeness' | 'auth' | 'languages'>, { started, ...setup }: ClientSetup): SiteClient => {
  const client = createClient(options.baseUrl.replace(/\/+$/, ''), { ...options.politeness, ...setup, access: options.auth, prefixes: Object.values(options.languages ?? {}) })
  started?.(client)
  return client
}

/**
 * Starts a recording: checks where it is to be written, then asks the site for a token and for its cache headers. An
 * earlier build there stays as it is until this one is finished.
 *
 * @param given - What to record, and where from.
 * @param setup - What its client may send, and what a caller replaces of it.
 * @param progress - Is told how far it is.
 */
export const createContext = async (given: GivenOptions, setup: ClientSetup, progress?: Progress): Promise<RecordContext> => {
  const base = given.baseUrl.replace(/\/+$/, '')
  const origin = (given.origin || PLACEHOLDER).replace(/\/+$/, '')
  const pathOf = pathsOn(base)
  const readOnly = setup.mode === 'read-only'
  // A rule with a mistake stops the recording before it asks the site anything.
  const sanitizer = readOnly && given.sanitize ? createSanitizer(createPolicy(given.sanitize, DEFAULTS)) : undefined
  const opened = openClient(given, setup)
  const { client, omissions } = readOnly ? watchOmissions(opened) : { client: opened, omissions: undefined }
  const log = given.log || ((line: string) => console.log(line))
  // Every form the origin is written in, as a link or encoded in a query value.
  const snapshot = createSnapshot({ out: given.out, oracleOut: given.oracleOut, relink: relinker(base, origin), log })
  await client.requestToken()
  const options = await settleLanguages({ client, pathOf, log }, { ...given, skipTypes: skippedTypes(given.skipTypes) })
  const languages: RecordContext['languages'] = {}
  // A preset is recorded with the resources of these types that an answer carries, so only `record` drops them everywhere.
  const skips = readOnly ? typeSkips([...NEVER_READ, ...options.skipTypes ?? []], options, languages, pathOf) : NO_SKIPS
  client.leaveOut(skips.leads)
  return {
    options,
    client,
    snapshot,
    log,
    progress,
    origin,
    pathOf,
    hasToken: 'authorization' in client.authorized(),
    authorized: client.authorized,
    // The first index the crawl reads.
    cache: await readCachePairs(client, indexPath(indexOrder(options.languages)[0]![1])),
    exclusion: { exclude: options.exclude, ids: new Set() },
    skips,
    sanitizer,
    waiting: [],
    omissions,
    pastLimits: { routes: 0, requests: 0 },
    broken: readOnly ? [] : undefined,
    failing: readOnly ? createFailingProbes(log) : undefined,
    publicPath: PUBLIC_PATH,
    readOnly,
    recorded: {},
    asked: new Set(),
    languages,
  }
}
