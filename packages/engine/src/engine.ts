import { compare, createReader, FilterError, parseFilter, passes, phpBool } from './filter.js'
import { pagedSearch, parseQuery, selfSearch, sortedSearch } from './query.js'
import { keyOf } from './hash.js'
import { Identity } from './identity.js'
import type { Identities, Session, Token } from './identity.js'
import { Store } from './store.js'
import { Writes } from './writes.js'
import type { WriteError } from './writes.js'
// Named apart from the `own` URL each write builds, which would shadow it.
import { hasOwn, own as member } from './own.js'
import type { Access, Document, Dump, Recorded, Resource, ResourceIdentifier } from './types.js'
import { clone } from './clone.js'
import { withoutTrailingSlashes } from './slashes.js'
import { relinker } from './origins.js'
import { CANVAS_BAD_REQUEST, CANVAS_NOT_FOUND } from './format.js'
import { checkInclude, checkPath } from './paths.js'
import { interfaceLanguage } from './language.js'
import { withCache } from './cache.js'
import type { PathError, Schema } from './paths.js'
import { CanvasPreview } from './canvas.js'
import { createRoutes } from './routes.js'
import { omitsQuietly } from './release.js'

export interface DrupalOptions {
  /** The origin the server answers for, written into every link. Default `https://drupal.invalid`. */
  baseUrl?: string
  /** JSON:API's base path. Default `/jsonapi`. */
  basePath?: string
  /** The accounts and consumers the mock signs in. A preset carries its own; these replace them. */
  identities?: Identities
  /** The time, for a token's expiry. A test moves it on through `createMock`'s `advanceTime`. */
  now?: () => number
  /**
   * JSON:API's own settings. `debug` answers as a site that turns on `jsonapi.debug`: from the fix for SA-CORE-2026-020
   * Drupal names the resources it leaves out of a document only then. Off by default, as it is in Drupal.
   */
  jsonapi?: { debug?: boolean }
}

export interface Drupal {
  /** A `fetch` answering as Drupal would. */
  fetch: (input: string | URL | Request, init?: RequestInit) => Promise<Response>
  /** Answers one request, for a transport of your own. */
  handle: (method: string, url: string, headers?: Record<string, string>, body?: string) => { status: number, headers: Record<string, string>, body: unknown }
  /** A token for a user of the preset, past the grant: a test's shortcut to a signed-in request. */
  tokenFor: (name: string, scopes?: string[]) => Token
  /** Drops every write and every token, back to the preset as built. */
  reset: () => void
  /** Names another origin in every link from now on: a server's, once it knows the port it bound. */
  rebase: (baseUrl: string) => void
  readonly manifest: Dump['manifest']
}

/** Each engine's answer to whether the page cache may keep a request, for the answers an extension gives in its place. */
export const cacheableRequests = new WeakMap<Drupal, (method: string, headers: Record<string, string>) => boolean>()

/** Each engine's answer to which language a request is answered in, for the answers an extension gives in its place. */
export const answerLanguages = new WeakMap<Drupal, (url: URL, headers: Record<string, string>) => string>()

/** The entity types JSON:API writes; a config entity type answers 405. */
const CONTENT_TYPES = new Set(['node', 'taxonomy_term', 'media', 'block_content', 'contact_message', 'menu_link_content', 'comment', 'user', 'file', 'path_alias', 'shortcut'])

const JSONAPI_DEFAULT = { version: '1.0', meta: { links: { self: { href: 'http://jsonapi.org/format/1.0/' } } } }

/** Drupal's page size, and its cap. */
const PAGE_LIMIT = 50

/** A sort by an entity's number. */
const BY_NUMBER = /^-?drupal_internal__(?!vid$|revision_id$)\w+$/

/** The paths Drupal serves an entity at by its number, whatever alias it has, with the attribute that holds the number. */
const ENTITY_PATHS = [
  { entity: 'node', key: 'drupal_internal__nid', route: '/node/{node}', pattern: /^\/node\/(\d+)$/ },
  { entity: 'user', key: 'drupal_internal__uid', route: '/user/{user}', pattern: /^\/user\/(\d+)$/ },
  { entity: 'taxonomy_term', key: 'drupal_internal__tid', route: '/taxonomy/term/{taxonomy_term}', pattern: /^\/taxonomy\/term\/(\d+)$/ },
]

const INFO: Record<number, string> = { 400: 'https://www.w3.org/Protocols/rfc2616/rfc2616-sec10.html#sec10.4.1', 403: 'https://www.w3.org/Protocols/rfc2616/rfc2616-sec10.html#sec10.4.4', 404: 'https://www.w3.org/Protocols/rfc2616/rfc2616-sec10.html#sec10.4.5', 405: 'https://www.w3.org/Protocols/rfc2616/rfc2616-sec10.html#sec10.4.6', 500: 'https://www.w3.org/Protocols/rfc2616/rfc2616-sec10.html#sec10.5.1' }

/** Drupal's refusal of a resource, before any reason it gives. */
const REFUSED = 'The current user is not allowed to GET the selected resource.'
/** And what it says of the relationships of a resource it refuses. */
const UNRELATED = 'The current user is not allowed to view this relationship.'

/** Whether a PATCH leaves a value as it was. */
const unchanged = (before: unknown, after: unknown): boolean => JSON.stringify(before) === JSON.stringify(after)

/** A relationship's targets, without the meta a client does not send. */
const identifiers = (data: unknown): unknown => (Array.isArray(data) ? data.map(identifiers) : data && typeof data === 'object' ? `${(data as ResourceIdentifier).type}:${(data as ResourceIdentifier).id}` : data ?? null)

/** A JSON:API error document as Drupal writes one: `via` is the request, `info` the RFC section. */
const error = (JSONAPI: NonNullable<Document['jsonapi']>, status: number, title: string, detail: string | undefined, via: string, source?: Record<string, string>): Document => ({
  jsonapi: JSONAPI,
  errors: [{ title, status: String(status), ...(detail !== undefined ? { detail } : {}), links: { via: { href: via }, info: { href: INFO[status] || INFO[404]! } }, ...(source ? { source } : {}) }],
})

const STATUS_TEXT: Record<number, string> = { 200: 'OK', 201: 'Created', 204: 'No Content', 302: 'Found', 303: 'See Other', 400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found', 405: 'Method Not Allowed', 422: 'Unprocessable Content', 500: 'Internal Server Error' }

/**
 * A path lookup's query, with its path as Drupal's router matches it.
 *
 * The router leaves out the path's own query and fragment, so `/blog?page=1` finds `/blog`. It also decodes the path,
 * which PHP has already decoded once from the query string, so `/tags/cocci%C3%B3n` is found whether or not the client
 * encoded it again for the query.
 */
const lookupQuery = (search: string): string => {
  const params = new URLSearchParams(search)
  const asked = params.get('path')
  if (!asked || !/[%?#]/.test(asked)) return search
  let path = asked.replace(/[?#].*$/s, '')
  try {
    path = decodeURIComponent(path)
  } catch {
    // Not an escape, such as a bare percent sign, so it is matched as it is.
  }
  if (path === asked) return search
  params.set('path', path)
  return params.toString()
}

/**
 * A Drupal JSON:API over a preset's dump.
 *
 * @param dump - The preset build.
 * @param options - The origin and base path to answer for.
 */
export const createDrupal = (dump: Dump, options: DrupalOptions = {}): Drupal => {
  let baseUrl = withoutTrailingSlashes(options.baseUrl || 'https://drupal.invalid')
  // A trailing slash on the base path would make every route an HTML 404.
  const basePath = withoutTrailingSlashes(options.basePath || '/jsonapi') || '/jsonapi'
  const placeholder = withoutTrailingSlashes(dump.manifest.origin)
  const languages = dump.manifest.languages
  const identities: Identities = options.identities || dump.identities || { accounts: [], consumers: [] }
  const store = new Store(dump)
  const rolesByUuid = () => new Map((store.get(dump.manifest.defaultLanguage, 'user_role--user_role') || []).map((role) => [role.id, role]))
  const identity = new Identity(dump, identities, () => store.get(dump.manifest.defaultLanguage, 'user--user') || [], rolesByUuid, options.now, new URL(baseUrl).hostname)
  const canvas = new CanvasPreview(dump, identity, options.now)
  const writes = new Writes(store, identity, dump.manifest.defaultLanguage)
  // Each type's path, as the index gives it: a module may serve a type at a path that is not its name.
  const routes = createRoutes(dump.index[dump.manifest.defaultLanguage])
  // The `jsonapi` object as the dump's Drupal writes it: the version it speaks.
  const JSONAPI = (dump.index[dump.manifest.defaultLanguage]?.jsonapi || JSONAPI_DEFAULT) as NonNullable<Document['jsonapi']>
  /**
   * Who the request being answered is, as far as reading goes: `access` is what the build recorded of the account, when
   * it recorded one. `handle` runs synchronously, so one is held.
   */
  let viewer: { id?: string | undefined, admin: boolean, administersUsers: boolean, administersComments: boolean, has: (permission: string) => boolean, access?: NonNullable<Dump['access']> | undefined } = { admin: false, administersUsers: false, administersComments: false, has: () => false }
  /** What the request's account may read of a type, or a visitor. */
  const accessOf = (langcode: string, type: string): Access | undefined => {
    const { defaultLanguage } = dump.manifest
    // The build reads an account in every language, so a type its language leaves out is one it reads all of.
    if (viewer.access) return (viewer.access[langcode] ?? viewer.access[defaultLanguage])?.[type]
    return dump.access?.[langcode]?.[type] ?? dump.access?.[defaultLanguage]?.[type]
  }
  const forbidden = (langcode: string, type: string): boolean => !!accessOf(langcode, type)?.forbidden
  /**
   * The first field of a filter path this reader may not read, on the collection's type or on a type a
   * relationship in the path reaches, and the path as Drupal names it: `uid.entity:user.mail`.
   */
  const refusedFilter = (langcode: string, type: string, path: string, all: boolean): { field: string, path: string } | undefined => {
    let types = new Set([type])
    const named: string[] = []
    for (const field of path.split('.')) {
      named.push(field)
      if ([...types].some((current) => hiddenFrom(langcode, { type: current }, all)?.includes(field))) return { field, path: named.join('.') }
      const next = new Set<string>()
      for (const current of types) {
        // The language's resources, or the default language's where it has none of a type, as a read falls back.
        for (const resource of resourcesOf(langcode, current) || []) {
          const data = resource.relationships?.[field]?.data
          for (const identifier of Array.isArray(data) ? data : data ? [data] : []) next.add(identifier.type)
        }
      }
      if (!next.size) return undefined
      types = next
      named.push(...new Set([...next].map((target) => `entity:${target.split('--')[0]}`)))
    }
    return undefined
  }

  /**
   * Whether a filter path crosses a relationship into a type no module lets a visitor filter. JSON:API's query guard
   * puts that type's access condition on the join, so the condition reads nothing there. A relationship's own `meta`
   * stays on the resource filtered.
   */
  const crossesUnfilterable = (langcode: string, type: string, path: string[]): boolean => {
    let types = new Set([type])
    for (const [index, field] of path.entries()) {
      const next = new Set<string>()
      for (const current of types) {
        // The language's resources, or the default language's where it has none of a type, as a read falls back.
        for (const resource of resourcesOf(langcode, current) || []) {
          const data = resource.relationships?.[field]?.data
          for (const identifier of Array.isArray(data) ? data : data ? [data] : []) next.add(identifier.type)
        }
      }
      if (!next.size || path[index + 1] === 'meta') return false
      if ([...next].some((target) => accessOf(langcode, target)?.unfilterable)) return true
      types = next
    }
    return false
  }

  /**
   * Whether a filter path ends at a field the reader does not see, of which a recording knows that some resources have
   * a value and not which. Nothing can be said to match it, a missing value included.
   */
  const crossesHidden = (schema: Schema, type: string, path: string[]): boolean => {
    let types = new Set([type])
    for (const field of path) {
      for (const current of types) {
        const entry = schema.hidden?.(current, field)
        const outcome = entry?.state === 'incomplete' ? entry.below : entry
        if (entry && outcome?.state !== 'empty') return true
      }
      types = new Set([...types].flatMap((current) => [...schema.targets(current, field) || []]))
    }
    return false
  }

  /** An access list's ids as a set, built once, since a list can be checked against every resource of a type. */
  const idSets = new WeakMap<string[], Set<string>>()
  const idSet = (ids: string[]): Set<string> => {
    let set = idSets.get(ids)
    if (!set) idSets.set(ids, set = new Set(ids))
    return set
  }
  /** Whether an extension added a resource in a language, or in the default one it falls back to. */
  const isFixture = (langcode: string, type: string, id: string): boolean =>
    [langcode, dump.manifest.defaultLanguage].some((language) => dump.fixtures?.[language]?.includes(`${type}:${id}`))
  /**
   * Whether an account reads a resource because its recording doesn't know of it: one created since, or an extension's
   * fixture. It is read even where the account is refused the rest of the type.
   */
  const isSince = (langcode: string, type: string, id: string): boolean => !!viewer.access && (store.isNew(id) || isFixture(langcode, type, id))
  /** Whether a comment waits for approval, which only someone who administers comments reads, and not its author. */
  const isPending = (resource: Resource): boolean => resource.type.startsWith('comment--') && resource.attributes?.status === false && !viewer.administersComments
  /** Whether a node was created here and is unpublished: no recording says who may read it, so the permissions do. */
  const isDraft = (resource: Resource): boolean => resource.type.startsWith('node--') && resource.attributes?.status === false && store.isNew(resource.id)
  const isOwnDraft = (resource: Resource): boolean => !!viewer.id && (resource.relationships?.uid?.data as ResourceIdentifier | null | undefined)?.id === viewer.id && viewer.has('view own unpublished content')
  /** Whether a draft is refused, as Drupal's node access and Content Moderation refuse one. */
  const isRefusedDraft = (resource: Resource): boolean => isDraft(resource) && !viewer.has('bypass node access') && !(viewer.has('access content') && (viewer.has('view any unpublished content') || isOwnDraft(resource)))
  /**
   * Whether a filter or a sort passes over a draft, which it does for a reader whom only `view any unpublished content`
   * lets read it: JSON:API's own check on a list doesn't know of that permission.
   */
  const isUnlisted = (resource: Resource): boolean => isDraft(resource) && !viewer.has('bypass node access') && !isOwnDraft(resource)
  const visible = (langcode: string, resource: Resource): boolean => {
    if (isPending(resource) || isRefusedDraft(resource)) return false
    const access = accessOf(langcode, resource.type)
    return !access?.visible || idSet(access.visible).has(resource.id) || isSince(langcode, resource.type, resource.id)
  }
  /** Whether a resource another one names is served with it: its type is not refused, and it is visible. */
  const reachable = (langcode: string, resource: Resource): boolean => !isPending(resource) && !isRefusedDraft(resource) && (isSince(langcode, resource.type, resource.id) || (visible(langcode, resource) && !forbidden(langcode, resource.type)))
  /**
   * Whether a reference names a revision that is no longer its target's default one, as an `entity_reference_revisions`
   * field does until its parent is saved again. Drupal loads the revision named, which only an administrator may read.
   * An account the build didn't record reads the whole dump, so it is asked only of the others.
   */
  const isStale = (identifier: ResourceIdentifier, target: Resource): boolean => {
    const named = (identifier.meta as { target_revision_id?: unknown } | undefined)?.target_revision_id
    const current = target.attributes?.drupal_internal__revision_id
    return !viewer.admin && named != null && current != null && String(named) !== String(current)
  }
  /** JSON:API Node Preview replaces core's include resolver, which loads the default revision, with one that loads the revision named. */
  const includesRevisions = !!dump.manifest.drupal.modules.jsonapi_node_preview
  /**
   * A list with the places of the resources Drupal leaves out without a word, which hold nothing the build could read.
   * The build found them by paging the list in its own order, and again by number, as an edit can move a resource in the
   * one and never does in the other. No other order can place them.
   */
  const withGaps = (langcode: string, type: string, resources: Resource[], sort: string[]): Array<Resource | undefined> => {
    const access = dump.access?.[langcode]?.[type] ?? dump.access?.[dump.manifest.defaultLanguage]?.[type]
    const [by] = sort
    const gaps = !by ? access?.gaps : BY_NUMBER.test(by) ? access?.gapsById : undefined
    if (!gaps) return resources
    const falling = !!by?.startsWith('-')
    // The resources as the build listed them, in the order its gaps are told in.
    const built = [...new Map([dump.manifest.defaultLanguage, langcode].flatMap((code) => dump.resources[code]?.[type] || []).map((resource) => [resource.id, resource])).values()]
    const number = by?.replace(/^-/, '')
    if (number) built.sort((a, b) => Number(a.attributes?.[number]) - Number(b.attributes?.[number]))
    // A gap follows a recorded resource. Where that one has been deleted since, it follows the one before.
    const present = new Set(resources.map((resource) => resource.id))
    const after = new Map<string, number>([['', gaps[''] || 0]])
    let last = ''
    for (const { id } of built) {
      if (present.has(id)) last = id
      after.set(last, (after.get(last) || 0) + (gaps[id] || 0))
    }
    const empty = (id: string): undefined[] => new Array<undefined>(after.get(id) || 0).fill(undefined)
    const places = [...empty(''), ...(falling ? [...resources].reverse() : resources).flatMap((resource) => [resource, ...empty(resource.id)])]
    return falling ? places.reverse() : places
  }
  /** What a signed-in user reads of their own account: everything but these. */
  const OWN_ACCOUNT_HIDDEN = ['status', 'access', 'login', 'init', 'roles']
  /**
   * The fields a request may not read of a resource. Signing in to an account the build didn't record opens the dump,
   * except other people's accounts, which only someone who administers users reads in full.
   */
  const hiddenFrom = (langcode: string, resource: { type: string, id?: string }, all: boolean): string[] | undefined => {
    if (!all) {
      const access = accessOf(langcode, resource.type)
      const withheld = resource.id ? access?.withheld?.[resource.id] : undefined
      return withheld ? [...(access?.hidden || []), ...withheld] : access?.hidden
    }
    if (resource.type !== 'user--user' || viewer.administersUsers) return undefined
    return resource.id && resource.id === viewer.id ? OWN_ACCOUNT_HIDDEN : accessOf(langcode, resource.type)?.hidden
  }

  /** The resource without the fields the anonymous user may not read, which Drupal leaves out without a word. */
  const readable = (langcode: string, resource: Resource, all: boolean): Resource => {
    const hidden = hiddenFrom(langcode, resource, all)
    if (!hidden?.length) return resource
    const out: Resource = { ...resource }
    const attributes = Object.fromEntries(Object.entries(resource.attributes || {}).filter(([key]) => !hidden.includes(key)))
    const relationships = Object.fromEntries(Object.entries(resource.relationships || {}).filter(([key]) => !hidden.includes(key)))
    // Drupal writes no key for an empty member.
    delete out.attributes
    delete out.relationships
    if (Object.keys(attributes).length) out.attributes = attributes
    if (Object.keys(relationships).length) out.relationships = relationships
    return out
  }
  /** What Drupal says when it refuses this reader a resource, as the build was told, or its answer with no reason in it. */
  const refusalOf = (langcode: string, resource: Resource): string => isPending(resource)
    ? `${REFUSED} The 'access comments' permission is required and the comment must be published.`
    : isRefusedDraft(resource) ? viewer.has('access content') ? REFUSED : `${REFUSED} The 'access content' permission is required.`
    : Object.entries(accessOf(langcode, resource.type)?.refusals || {}).find(([, ids]) => !ids.length || idSet(ids).has(resource.id))?.[0] ?? REFUSED
  /** A resource no user reads: in the dump with its data so it filters and sorts as Drupal's, never served. */
  const isPhantom = (langcode: string, resource: Resource): boolean => {
    const phantom = (dump.access?.[langcode]?.[resource.type] ?? dump.access?.[dump.manifest.defaultLanguage]?.[resource.type])?.phantom
    return !!phantom && idSet(phantom).has(resource.id)
  }
  /** What this reader is never served, though it be an account that opens the whole dump. */
  const isWithheld = (langcode: string, resource: Resource): boolean => isPhantom(langcode, resource) || isRefusedDraft(resource)
  const individualHref = (prefix: string, resource: Resource): string => `${baseUrl}${prefix}${basePath}/${routes.pathOf(resource.type)}/${resource.id}`
  const omission = (prefix: string, resources: Resource[]) => ({
    detail: 'Some resources have been omitted because of insufficient authorization.',
    links: {
      help: { href: 'https://www.drupal.org/docs/8/modules/json-api/filtering#filters-access-control' },
      ...Object.fromEntries(resources.map((resource) => { const href = individualHref(prefix, resource); return [`item--${keyOf(href)}`, { href, meta: { rel: 'item', detail: 'The current user is not allowed to GET the selected resource.' } }] })),
    },
  })
  /** The resource types the index lists, which answer with an empty collection when the dump holds none. */
  const listed = new Set(Object.keys(dump.index[dump.manifest.defaultLanguage]?.links || {}).filter((key) => key !== 'self'))
  // Drupal answers a path no route takes, or a route the user may not reach, from its exception page: kept as any
  // visitor's answer is, but varied by consumer alone. A dump without the site's cache headers sends none.
  const { cache } = dump.manifest
  const fromExceptionPage = cache ? { vary: cache.private.vary ?? '' } : {}
  const neverCached = cache ? { 'cache-control': cache.private['cache-control']! } : {}
  const html404 = (path: string) => ({ status: 404, headers: { 'content-type': 'text/html; charset=UTF-8', ...fromExceptionPage }, body: `<!DOCTYPE html><html><body><h1>Page not found</h1><p>The requested page "${path}" could not be found.</p></body></html>` })
  const prefixes = Object.entries(languages).filter(([, prefix]) => prefix).sort((a, b) => b[1].length - a[1].length)

  /** The language and the path after its prefix. */
  const language = (path: string): { langcode: string, prefix: string, rest: string } => {
    for (const [langcode, prefix] of prefixes) {
      if (path === `/${prefix}` || path.startsWith(`/${prefix}/`)) return { langcode, prefix: `/${prefix}`, rest: path.slice(prefix.length + 1) || '/' }
    }
    return { langcode: dump.manifest.defaultLanguage, prefix: '', rest: path }
  }

  /** Every absolute link in the dump points at the placeholder; the server's base URL takes its place. */
  let served = relinker(placeholder, baseUrl)
  const relink = <T>(value: T): T => JSON.parse(served(JSON.stringify(value))) as T

  /**
   * The language the request is answered in: the interface language, which the site may detect from the account
   * before the URL. Set per request, as `viewer` is.
   */
  let spoken = dump.manifest.defaultLanguage
  const spokenIn = (path: string, requestHeaders: Record<string, string>): string => {
    const session = identity.session(requestHeaders)
    const preferred = 'invalid' in session ? undefined : (session.user?.attributes as { preferred_langcode?: string } | undefined)?.preferred_langcode
    return interfaceLanguage(languages, dump.manifest.defaultLanguage, dump.manifest.negotiation?.interface, path, preferred || undefined, dump.manifest.negotiation?.selected)
  }
  /** The language a request is answered in. Canvas's content API answers in the language of the page it is asked for, by the prefix of its requestUri. */
  const answersIn = (url: URL, requestHeaders: Record<string, string>): string => {
    const page = url.pathname === '/canvas/content-api' ? url.searchParams.get('requestUri') : null
    return spokenIn(page?.startsWith('/') ? page : url.pathname, requestHeaders)
  }
  /** The configuration entity types, whose text Drupal translates into the interface language. */
  const configTypes = new Set(Object.entries(dump.filters || {}).filter(([, filters]) => filters.config).map(([type]) => type))
  const quiet = omitsQuietly(dump.manifest.drupal.core)
  /** Whether a document names what it omits: always before the fix for SA-CORE-2026-020, and after it in debug mode. */
  const namesOmissions = !quiet || !!options.jsonapi?.debug
  /** Whether a type is configuration: as the filter probes found it, or by its entity type for a dump built without them. */
  const isConfig = (type: string): boolean => (dump.filters ? configTypes.has(type) : !CONTENT_TYPES.has(type.split('--')[0]!))
  const spokenCache = new WeakMap<Resource[], Map<string, { texts: Resource[], resources: Resource[] }>>()
  /**
   * A type's resources in a language, as the request reads them. Configuration keeps the language's links and takes
   * its text from the interface language, as Drupal answers an account that reads one language under another's prefix.
   */
  const held = (langcode: string, type: string): Resource[] | undefined => {
    const resources = store.get(langcode, type)
    if (!resources || spoken === langcode || !configTypes.has(type)) return resources
    const texts = store.get(spoken, type)
    if (!texts) return resources
    let bySpoken = spokenCache.get(resources)
    if (!bySpoken) spokenCache.set(resources, bySpoken = new Map())
    const cached = bySpoken.get(spoken)
    if (cached?.texts === texts) return cached.resources
    const byId = new Map(texts.map((resource) => [resource.id, resource]))
    const translated = resources.map((resource) => {
      const text = byId.get(resource.id)
      return text?.attributes ? { ...resource, attributes: text.attributes } : resource
    })
    bySpoken.set(spoken, { texts, resources: translated })
    return translated
  }

  /** A type's resources in a language: a resource with no translation there is listed in its default language, as Drupal lists it. */
  const resourcesOf = (langcode: string, type: string): Resource[] | undefined => {
    const translated = held(langcode, type)
    const defaults = held(dump.manifest.defaultLanguage, type)
    if (!translated) return defaults ?? (listed.has(type) ? [] : undefined)
    if (!defaults || langcode === dump.manifest.defaultLanguage) return translated
    const byId = new Map(translated.map((resource) => [resource.id, resource]))
    const merged = defaults.map((resource) => byId.get(resource.id) ?? resource)
    const known = new Set(defaults.map((resource) => resource.id))
    return [...merged, ...translated.filter((resource) => !known.has(resource.id))]
  }

  /** A resource in a language, or its default translation, as Drupal falls back. */
  const find = (langcode: string, identifier: ResourceIdentifier): Resource | undefined =>
    held(langcode, identifier.type)?.find((resource) => resource.id === identifier.id)
    ?? held(dump.manifest.defaultLanguage, identifier.type)?.find((resource) => resource.id === identifier.id)

  /** Sparse fieldsets applied to a resource, after the user's field access. */
  const sparse = (resource: Resource, fields: Record<string, unknown> | undefined, langcode = dump.manifest.defaultLanguage, all = true): Resource => {
    resource = readable(langcode, resource, all)
    const wanted = fields?.[resource.type]
    if (typeof wanted !== 'string') return resource
    const keep = new Set(wanted.split(',').map((name) => name.trim()).filter(Boolean))
    const pick = <T extends Record<string, unknown>>(entries: T | undefined): T | undefined => {
      if (!entries) return undefined
      const picked = Object.fromEntries(Object.entries(entries).filter(([key]) => keep.has(key)))
      return Object.keys(picked).length ? picked as T : undefined
    }
    const out: Resource = { type: resource.type, id: resource.id, ...(resource.links ? { links: resource.links } : {}) }
    const attributes = pick(resource.attributes)
    const relationships = pick(resource.relationships)
    if (attributes) out.attributes = attributes
    if (relationships) out.relationships = relationships
    if (resource.meta) out.meta = resource.meta
    return out
  }

  /** The resources `include` names, in the order they are met, each once. */
  /** Drupal writes `included` only when something was included. */
  const withIncluded = (document: Document, included: Resource[]): void => { if (included.length) document.included = included }

  const include = (langcode: string, roots: Resource[], paths: string[], fields: Record<string, unknown> | undefined, all: boolean, omitted: Resource[]): Resource[] => {
    // A compound document lists each resource once: what `data` carries is never included again.
    const seen = new Set<string>(roots.map((resource) => `${resource.type}:${resource.id}`))
    const included: Resource[] = []
    for (const path of paths) {
      let resources = roots
      for (const head of path.split('.')) {
        const next: Resource[] = []
        for (const resource of resources) {
          // A relationship the user may not read is walked as if it were not there, and a target of a forbidden type is omitted.
          const relationship = member(readable(langcode, resource, all).relationships, head)
          if (!relationship) continue
          const identifiers = Array.isArray(relationship.data) ? relationship.data : relationship.data ? [relationship.data] : []
          for (const identifier of identifiers) {
            const target = find(langcode, identifier)
            if (!target) continue
            if (isWithheld(langcode, target) || (!all && (!reachable(langcode, target) || (includesRevisions && isStale(identifier, target))))) {
              if (!omitted.includes(target)) omitted.push(target)
              continue
            }
            // Walked again along another path, listed once.
            next.push(target)
            const key = `${target.type}:${target.id}`
            if (seen.has(key)) continue
            seen.add(key)
            included.push(sparse(target, fields, langcode, all))
          }
        }
        if (!next.length) break
        resources = next
      }
    }
    return included
  }

  /** A filter's reader, over the stored values: a field the visitor may not read was refused before any is read. */
  const read = (langcode: string) => createReader((identifier) => find(langcode, identifier))

  /** The dump as the filter path check reads it. */
  const pathSchema = (langcode: string, all: boolean): Schema => ({
    // The build probed the paths as a visitor, and then which of the refused fields each account is refused, both in
    // the default language alone.
    filters: (type) => {
      const filters = dump.filters?.[type]
      return filters && viewer.access ? { ...filters, refused: viewer.access[dump.manifest.defaultLanguage]?.[type]?.unsortable || [] } : filters
    },
    fields: (type) => (resourcesOf(langcode, type)?.length ? fieldsOf(langcode, type) : undefined),
    targets: (type, field) => {
      const resources = resourcesOf(langcode, type) || []
      if (!resources.some((resource) => resource.relationships && hasOwn(resource.relationships, field))) return undefined
      const targets = new Set<string>()
      for (const resource of resources) {
        const data = resource.relationships?.[field]?.data
        for (const identifier of Array.isArray(data) ? data : data ? [data] : []) targets.add(identifier.type)
      }
      return targets
    },
    // A signed-in reader is refused only another person's account fields, unless they administer users.
    refuses: (type) => !all || (type === 'user--user' && !viewer.administersUsers),
    // The recording asked as a visitor and as an administrator. What it knows of an account's own refusals is in its access.
    hidden: (type, field) => {
      if (viewer.access) return undefined
      const reader = all && (type !== 'user--user' || viewer.administersUsers) ? 'administrator' : 'visitor'
      const fields = dump.hiddenFields?.[type]?.[reader]
      return fields && hasOwn(fields, field) ? fields[field] : undefined
    },
  })

  /**
   * The types a relationship may name: the bundles its field's settings choose, or every bundle where they choose none.
   * A base field, and one whose settings the build didn't read, may name every bundle of what its data names.
   */
  const permitted = (type: string, field: string, named = new Set<string>()): Set<string> => {
    const [entityType, bundle] = type.split('--')
    const read = (config: string) => (store.get(dump.manifest.defaultLanguage, config) || []).map((resource) => resource.attributes || {})
      .filter((attributes) => attributes.entity_type === entityType && attributes.field_name === field)
    const settings = <T>(attributes: Record<string, unknown> | undefined) => attributes?.settings as T | undefined
    const target = settings<{ target_type?: string }>(read('field_storage_config--field_storage_config')[0])?.target_type
    const bundles = settings<{ handler_settings?: { target_bundles?: Record<string, string> | null } }>(read('field_config--field_config').find((attributes) => attributes.bundle === bundle))?.handler_settings?.target_bundles
    const chosen = Object.values(bundles || {})
    if (target && chosen.length) return new Set(chosen.map((name) => `${target}--${name}`))
    const kinds = target ? [target] : [...named].map((name) => name.split('--')[0]!)
    const types = [...listed, ...Object.keys(dump.resources[dump.manifest.defaultLanguage] || {})]
    return new Set([...types.filter((name) => kinds.includes(name.split('--')[0]!)), ...named])
  }

  /** Drupal's refusal of an include on the resources a document holds, or nothing when it can walk each path. */
  const refusedInclude = (langcode: string, resources: Resource[], paths: string[], all: boolean): PathError | undefined => {
    const { targets } = pathSchema(langcode, all)
    return checkInclude({
      targets: (type, field) => permitted(type, field, targets(type, field)),
      relationships: (type) => {
        const held = resourcesOf(langcode, type)
        return held?.length ? [...new Set(held.flatMap((resource) => Object.keys(resource.relationships || {})))] : undefined
      },
      // A filter by a relationship needs its `id`, so a field that took one without it is an attribute, as is one a
      // resource shows. A refusal says nothing of which it is.
      unseen: (type, field) => {
        const known = Object.values(dump.hiddenFields?.[type] || {}).flatMap((fields) => (hasOwn(fields, field) && fields[field]!.state !== 'missing' ? [fields[field]!] : []))
        return known.length > 0 && !fieldsOf(langcode, type).has(field) && known.every((entry) => (entry.state === 'incomplete' ? entry.specifiers.includes('id') : entry.state === 'refused' || entry.state === 'failed'))
      },
    }, resources.map((resource) => resource.type), paths)
  }

  /** The field names a type has, from its resources: a filter on another is Drupal's 400. */
  const fieldsOf = (langcode: string, type: string): Set<string> => {
    const names = new Set(['id', 'type'])
    for (const resource of resourcesOf(langcode, type) || []) {
      for (const name of Object.keys(resource.attributes || {})) names.add(name)
      for (const name of Object.keys(resource.relationships || {})) names.add(name)
    }
    return names
  }

  // C. A recorded route answers unprefixed for the default language, as Drupal does.
  const defaultPrefix = languages[dump.manifest.defaultLanguage] ? `/${languages[dump.manifest.defaultLanguage]}` : ''
  const recorded = (method: string, path: string, search: string, marker = ''): Recorded | undefined => {
    // A request with a query string answers only from a recording of that query: the unqueried answer is not its answer.
    const keyed = (prefix: string) => `${method} ${prefix}${path}${search ? `?${sortedSearch(search)}` : ''}${marker}`
    const keys = [keyed('')]
    if (defaultPrefix && !prefixes.some(([, prefix]) => path === `/${prefix}` || path.startsWith(`/${prefix}/`))) keys.push(keyed(defaultPrefix))
    for (const key of keys) if (dump.recorded[key]) return dump.recorded[key]
    return undefined
  }
  /**
   * A recorded route as the request's account got it. The build keeps an account's own answer where it isn't the
   * visitor's, and wherever a visitor is refused, so a visitor's refusal is never an account's.
   */
  const answered = (method: string, path: string, search: string): Recorded | undefined => {
    const hit = recorded(method, path, search)
    if (!viewer.access) return hit
    return recorded(method, path, search, `#${viewer.id}`) ?? (hit?.status === 403 ? undefined : hit)
  }
  /**
   * JSON:API Menu Items over its path's recording, with the filters the route takes applied as the module applies
   * them: `enabled`, `menu_name`, `parent`, `min_depth` and `max_depth`. A query with another filter is no recording's.
   */
  const menuItems = (method: string, path: string, search: string): Recorded | undefined => {
    if (!/\/menu_items\/[^/]+$/.test(path) || !search) return undefined
    const base = answered(method, path, '')
    if (!base || base.status !== 200) return undefined
    const query = parseQuery(search)
    const filters = (query.filter || {}) as Record<string, unknown>
    const known = new Set(['enabled', 'menu_name', 'parent', 'min_depth', 'max_depth'])
    if (Object.keys(filters).some((name) => !known.has(name)) || Object.keys(query).some((name) => !['filter', 'fields'].includes(name))) return undefined
    const document = clone(base.body) as { data?: Resource[] }
    let items = document.data || []
    const parentOf = new Map(items.map((item) => [item.id, String((item.attributes as { parent?: string } | undefined)?.parent || '')]))
    const depthOf = (id: string): number => { let depth = 1; let parent = parentOf.get(id) || ''; while (parent) { depth++; parent = parentOf.get(parent) || '' } return depth }
    if (filters.enabled !== undefined) items = items.filter((item) => !!(item.attributes as { enabled?: boolean } | undefined)?.enabled === phpBool(filters.enabled))
    if (filters.menu_name !== undefined) items = items.filter((item) => (item.attributes as { menu_name?: string } | undefined)?.menu_name === undefined || (item.attributes as { menu_name?: string }).menu_name === String(filters.menu_name))
    if (filters.parent !== undefined) { const root = String(filters.parent); const under = (id: string): boolean => { let parent = parentOf.get(id) || ''; while (parent) { if (parent === root) return true; parent = parentOf.get(parent) || '' } return false }; items = items.filter((item) => under(item.id)) }
    if (filters.min_depth !== undefined) items = items.filter((item) => depthOf(item.id) >= Number(filters.min_depth))
    if (filters.max_depth !== undefined) items = items.filter((item) => depthOf(item.id) <= Number(filters.max_depth))
    const fields = query.fields as Record<string, unknown> | undefined
    document.data = items.map((item) => sparse(item, fields))
    return { ...base, body: document }
  }

  const stampOf = (now = new Date()): string => now.toISOString().replace(/\.\d{3}Z$/, '+00:00')
  const typePath = (type: string): string => routes.pathOf(type)

  // Drupal names the language it answered in on every response: the interface language, which follows the prefix
  // unless the site ranks a signed-in account's own language above it.
  // It sets the cache headers on every response too, by whether its page cache may keep the request.
  const handle: Drupal['handle'] = (method, input, requestHeaders = {}, requestBody) => {
    // Asked before the answer, as a logout ends the session it was asked with.
    const cacheable = pageCacheable(method, requestHeaders)
    const langcode = answersIn(new URL(input, baseUrl), requestHeaders)
    spoken = langcode
    const answer = respond(method, input, requestHeaders, requestBody)
    return withCache(cache, cacheable, { ...answer, headers: { ...answer.headers, 'content-language': langcode } })
  }

  /** Whether Drupal's page cache may keep a request: a GET or HEAD with no token and no signed-in session. */
  const pageCacheable = (method: string, requestHeaders: Record<string, string>): boolean => {
    const upper = method.toUpperCase()
    if (upper !== 'GET' && upper !== 'HEAD') return false
    if (Object.keys(requestHeaders).some((name) => name.toLowerCase() === 'authorization')) return false
    return !identity.cookieSession(requestHeaders).user
  }

  /**
   * What Decoupled Router says of an entity's own path, such as `/node/1`, when it can't answer with the entity: a 404
   * that names the parameter when the site has no such entity, and a 403 when the reader may not view it.
   */
  const refusedEntity = (langcode: string, path: string, all: boolean) => {
    const own = dump.manifest.drupal.modules.decoupled_router ? ENTITY_PATHS.find(({ pattern }) => pattern.test(path)) : undefined
    if (!own) return undefined
    const id = own.pattern.exec(path)![1]!
    const headers = { 'content-type': 'application/json' }
    // A type the dump lists and holds none of may have had one made since.
    const types = [...new Set([...listed, ...Object.keys(dump.resources[dump.manifest.defaultLanguage] || {})])].filter((type) => type.startsWith(`${own.entity}--`))
    const numbered = types.flatMap((type) => resourcesOf(langcode, type) || []).filter((resource) => resource.attributes?.[own.key] != null)
    // With no numbered entity of the kind in the dump, nothing says which there are.
    if (!numbered.length) return undefined
    const entity = numbered.find((resource) => String(resource.attributes![own.key]) === id)
    if (!entity) return { status: 404, headers, body: { message: `The "${own.entity}" parameter was not converted for the path "${own.route}" (route name: "entity.${own.entity}.canonical")` } }
    // Druxt's module builds the route's URL again without the entity, and its error takes the refusal's place.
    const refused = isWithheld(langcode, entity) || (!all && !reachable(langcode, entity))
    if (refused && dump.manifest.drupal.modules.druxt) return { status: 500, headers, body: { message: 'Unable to build route URL.', details: `Some mandatory parameters are missing ("${own.entity}") to generate a URL for route "entity.${own.entity}.canonical".` } }
    if (refused) return { status: 403, headers, body: { message: 'Access denied for entity.', details: 'This user does not have access to view the resolved entity. Please authenticate and try again.' } }
    return undefined
  }

  const respond: Drupal['handle'] = (method, input, requestHeaders = {}, requestBody) => {
    const url = new URL(input, baseUrl)
    const path = withoutTrailingSlashes(url.pathname) || '/'
    const sent = url.search.replace(/^\?/, '')
    const search = language(path).rest === '/router/translate-path' ? lookupQuery(sent) : sent
    const query = parseQuery(search)
    // Decoupled Router's 404 names the path as it was asked, whatever the lookup made of it.
    const unresolved = () => `Unable to resolve path ${String((parseQuery(sent).path as string | undefined) ?? '')}.`
    const upper = method.toUpperCase()
    const headers = { 'content-type': 'application/vnd.api+json' }
    const html = (status: number, title: string) => ({ status, headers: { 'content-type': 'text/html; charset=UTF-8' }, body: `<!DOCTYPE html><html><body><h1>${title}</h1></body></html>` })

    // Who asks. A token the mock did not issue is refused as Drupal refuses one.
    const resolved = identity.session(requestHeaders)
    // Canvas Headless answers a token Drupal does not know with its own problem document, which the build recorded.
    const unauthorized = 'invalid' in resolved && (path === '/canvas/content-api' || path === '/canvas/content-api/entity') ? dump.recorded['GET /canvas/content-api#unauthorized'] : undefined
    if (unauthorized) return { status: unauthorized.status, headers: unauthorized.headers, body: relink(unauthorized.body) }
    if ('invalid' in resolved) return { status: 401, headers: { 'content-type': 'text/html; charset=UTF-8', 'www-authenticate': `Bearer realm="OAuth", error="access_denied", error_description="${resolved.invalid}"` }, body: '<!DOCTYPE html><html><body><h1>Unauthorized</h1></body></html>' }
    const session: Session = resolved
    const held = identity.permissions(session)
    viewer = { id: session.user?.id, admin: held.admin, administersUsers: held.admin || held.has('administer users'), administersComments: held.admin || held.has('administer comments'), has: held.has, access: session.user && dump.accounts?.[session.user.id] }
    // An account the build didn't record reads the whole dump, as the administrator's crawl read it.
    const all = !!session.user && !viewer.access
    const { langcode: lang0, prefix: prefix0 } = language(path)

    // Simple OAuth and the user module.
    const form = () => new URLSearchParams(requestBody || '')
    if (path === '/oauth/token') {
      if (upper !== 'POST') return html(405, 'Method Not Allowed')
      const { status, body } = canvas.grant(form()) ?? identity.grant(form())
      return { status, headers: { 'content-type': 'application/json; charset=UTF-8', 'cache-control': 'no-store, private' }, body }
    }
    if (path === '/oauth/userinfo') {
      const claims = identity.userinfo(session, baseUrl, prefix0 || defaultPrefix)
      if (claims) return { status: 200, headers: { 'content-type': 'application/json; charset=UTF-8' }, body: claims }
      const refused = html(403, 'Access denied')
      return { ...refused, headers: { ...refused.headers, ...fromExceptionPage } }
    }
    if (path === '/oauth/authorize') {
      const answer = identity.authorize(query, session)
      const page = answer.location ? { status: 302, headers: { location: answer.location }, body: '' } : html(answer.status, answer.status === 403 ? 'Access denied' : 'Bad Request')
      return { ...page, headers: { ...page.headers, ...neverCached } }
    }
    if (path === `${prefix0}/user/login` || path === '/user/login') {
      if (upper !== 'POST' || query._format !== 'json') return html(upper === 'POST' ? 400 : 200, 'Log in')
      let credentials: { name?: string, pass?: string } | null
      try {
        credentials = JSON.parse(requestBody || '{}') as typeof credentials
      } catch {
        // Drupal's serializer throws on it, and the request ends as its error page.
        return { status: 500, headers: { 'content-type': 'text/plain; charset=UTF-8' }, body: 'The website encountered an unexpected error. Try again later.' }
      }
      if (!credentials || typeof credentials !== 'object' || !credentials.name || !credentials.pass) return { status: 400, headers: { 'content-type': 'application/json' }, body: { message: 'Missing credentials.' } }
      const answer = identity.login(String(credentials.name || ''), String(credentials.pass || ''))
      return { status: answer.status, headers: { 'content-type': 'application/json', ...(answer.cookie ? { 'set-cookie': answer.cookie } : {}) }, body: answer.body }
    }
    if (path === `${prefix0}/user/logout` || path === '/user/logout') {
      const asked = upper === 'POST' && query._format === 'json'
      const refused = asked ? identity.logoutRefusal(requestHeaders, query.token) : undefined
      if (refused) return { status: 403, headers: { 'content-type': 'application/json' }, body: { message: refused } }
      const dropped = identity.logout(requestHeaders)
      return { status: asked ? 204 : 303, headers: { ...(asked ? {} : { location: `${baseUrl}${prefix0 || '/'}` }), ...(dropped ? { 'set-cookie': dropped } : {}) }, body: '' }
    }
    if (path === '/session/token') return { status: 200, headers: { 'content-type': 'text/plain; charset=UTF-8', ...neverCached }, body: identity.csrf(requestHeaders) }
    void lang0

    // Canvas Headless's draft preview: an assertion for an editor's cookie session, and the renewal that redirects.
    if (canvas.available) {
      const typed = (prefix: string) => Object.keys(dump.resources[dump.manifest.defaultLanguage] || {}).filter((type) => type.startsWith(prefix)).flatMap((type) => store.get(dump.manifest.defaultLanguage, type) || [])
      const answer = canvas.route(upper, path, query, requestHeaders, baseUrl, relink, typed)
      if (answer) return answer
    }

    // A HEAD is answered as its GET is, as Drupal answers it; the transport leaves the body out.
    const lookup = upper === 'HEAD' ? 'GET' : upper
    // A preview token reads the content API's drafts, which the build recorded apart.
    const previewed = session.preview && (path === '/canvas/content-api' || path === '/canvas/content-api/entity')
    const hit = previewed ? recorded(lookup, path, search, '#preview') : answered(lookup, path, search) ?? menuItems(lookup, path, search)
    if (hit) {
      const body = relink(hit.body)
      // A JSON:API answer names the request it answered: the path as Drupal wrote it, under its language prefix, with the request's query.
      const document = body as { links?: { self?: { href?: string } } } | null
      if (document && typeof document === 'object' && !Array.isArray(document) && document.links?.self?.href) {
        const recordedPath = new URL(document.links.self.href, baseUrl).pathname
        document.links.self.href = `${baseUrl}${recordedPath}${search ? `?${selfSearch(search)}` : ''}`
      }
      if (search !== sent && hit.status === 404 && body && typeof body === 'object' && 'message' in body) body.message = unresolved()
      return { status: hit.status, headers: hit.headers, body }
    }
    // Canvas Headless answers a path it does not know as it answered the path no site has, when the build recorded that,
    // and a requestUri that is not site-relative as it answered the one the build sent. The rule is Canvas's own.
    if (lookup === 'GET' && path === '/canvas/content-api') {
      const requestUri = query.requestUri
      const valid = typeof requestUri === 'string' && requestUri.startsWith('/') && !requestUri.startsWith('//') && !requestUri.includes('\\') && !requestUri.includes('#')
      const answer = recorded(lookup, path, `requestUri=${encodeURIComponent(valid ? CANVAS_NOT_FOUND : CANVAS_BAD_REQUEST)}`)
      if (answer) return { status: answer.status, headers: answer.headers, body: relink(answer.body) }
    }
    // Decoupled Router answers for the paths the build recorded, and as itself for the rest, under any language's prefix.
    if (language(path).rest === '/router/translate-path') {
      const asked = String((query.path as string | undefined) ?? '')
      // The route answers JSON alone, and reads no parameter but the path.
      if (query._format !== undefined && query._format !== 'json') return { status: 406, headers: { 'content-type': 'text/xml; charset=UTF-8' }, body: '<?xml version="1.0"?>\n<response><message>No route found for the specified format. Supported formats: json.</message></response>\n' }
      const pathOnly = new URLSearchParams({ path: asked }).toString()
      const plain = sortedSearch(search) === sortedSearch(pathOnly) ? undefined : answered(lookup, path, pathOnly)
      if (plain) return { status: plain.status, headers: plain.headers, body: relink(plain.body) }
      // A path under another language's prefix resolves as its own router answers it when that answer names its
      // language: an entity from Decoupled Router 2.1.0, or a view where Druxt adds one. The answer is in the router's
      // language.
      const other = language(asked)
      if (other.prefix) {
        const route = `${other.prefix}/router/translate-path`
        // A recording of the whole query comes before one of the path alone, here and below.
        const own = answered(lookup, route, search) ?? answered(lookup, route, pathOnly)
        const found = own?.body as { entity?: { langcode?: string }, view?: { langcode?: string } } | null | undefined
        if (own && own.status === 200 && found && typeof found === 'object' && (found.entity?.langcode || found.view?.langcode)) {
          const routerLanguage = language(path).langcode
          const body = relink(own.body) as { isHomePath?: boolean }
          // Another language's front page is not the home path in the router's language.
          if (body.isHomePath && routerLanguage !== other.langcode) body.isHomePath = false
          return { status: own.status, headers: { ...own.headers, 'content-language': routerLanguage }, body }
        }
      }
      // Anything else, such as a stock view, drops the prefix and resolves the rest in the router's own language. Its 404
      // names the path as it was asked, so only another answer is the same.
      if (other.prefix) {
        const params = new URLSearchParams(search)
        params.set('path', other.rest)
        const answer = answered(lookup, path, params.toString()) ?? answered(lookup, path, new URLSearchParams({ path: other.rest }).toString())
        if (answer && answer.status !== 404) return { status: answer.status, headers: answer.headers, body: relink(answer.body) }
      }
      const refused = refusedEntity(language(path).langcode, other.rest, all)
      if (refused) return refused
      return { status: 404, headers: { 'content-type': 'application/json' }, body: { message: unresolved(), details: 'None of the available methods were able to find a match for this path.' } }
    }

    const { langcode, prefix, rest } = language(path)
    if (rest !== basePath && !rest.startsWith(`${basePath}/`)) return html404(path)
    const via = `${baseUrl}${prefix}${rest}${search ? `?${search}` : ''}`
    const self = `${baseUrl}${prefix}${rest}${search ? `?${selfSearch(search)}` : ''}`
    if (upper !== 'GET' && upper !== 'HEAD') {
      if (rest === basePath) return { status: 405, headers, body: error(JSONAPI, 405, 'Method Not Allowed', `No route found for "${upper} ${path}": Method Not Allowed (Allow: GET, HEAD)`, via) }
      const refused = identity.csrfRefusal(requestHeaders)
      if (refused) return { status: 403, headers, body: error(JSONAPI, 403, 'Forbidden', refused, via) }
      return write(upper, path, rest, prefix, langcode, session, requestBody, via, all)
    }

    // The index.
    if (rest === basePath) {
      const index = dump.index[langcode] ?? dump.index[dump.manifest.defaultLanguage]
      return index ? { status: 200, headers, body: relink(index) } : html404(path)
    }

    const segments = rest.slice(basePath.length + 1).split('/').filter(Boolean)
    // JSON:API Menu Items answers from the recordings; a menu it has none for is Drupal's 404.
    if (segments[0] === 'menu_items') {
      return { status: 404, headers, body: error(JSONAPI, 404, 'Not Found', `The "menu" parameter was not converted for the path "${basePath}/menu_items/{menu}" (route name: "jsonapi_menu_items.menu")`, via) }
    }
    // A path no JSON:API route answers is Drupal's HTML 404, as is a type the index does not list.
    const route = routes.match(segments)
    if (!route) return html404(path)
    const { type } = route
    // Past the type's own path: an id, then a field for what it relates to, or `relationships` and a field. More is no route.
    const [id, related, relationName, ...beyond] = segments.slice(route.length)
    if (beyond.length || (relationName && related !== 'relationships')) return html404(path)
    const collection = resourcesOf(langcode, type)
    if (!collection) return html404(path)
    if (!all && forbidden(langcode, type) && !(id && isSince(langcode, type, id))) return { status: 403, headers, body: error(JSONAPI, 403, 'Forbidden', 'The current user is not allowed to GET the selected resource.', via) }
    const fields = query.fields as Record<string, unknown> | undefined
    const includes = typeof query.include === 'string' && query.include !== '' && query.include !== '0' ? query.include.split(',').map((item) => item.trim()) : []

    // One resource, or its related resources.
    if (id) {
      const resource = find(langcode, { type, id })
      if (!resource) return { status: 404, headers, body: error(JSONAPI, 404, 'Not Found', `The "entity" parameter was not converted for the path "${basePath}/${typePath(type)}/{entity}" (route name: "jsonapi.${type}.individual")`, via) }
      // Drupal refuses the resource before it reads the query, so its answer without one, which may name the permission
      // it wants, is its answer with any.
      const refused = !all && !related ? answered('GET', path, '') : undefined
      if (refused?.status === 403) return { status: 403, headers: refused.headers, body: relink(refused.body) }
      if (isWithheld(langcode, resource) || (!all && !visible(langcode, resource))) {
        const detail = all && !isRefusedDraft(resource) ? REFUSED : refusalOf(langcode, resource)
        // Of its relationships, Drupal gives the same reason in other words. Of the resource, it names the plain path.
        if (related) return { status: 403, headers, body: error(JSONAPI, 403, 'Forbidden', detail.replace(REFUSED, UNRELATED), via) }
        return { status: 403, headers, body: error(JSONAPI, 403, 'Forbidden', detail, via.split('?')[0]!, { pointer: '/data' }) }
      }
      const omitted: Resource[] = []
      const badInclude = (resources: Resource[]) => {
        const problem = includes.length ? refusedInclude(langcode, resources, includes, all) : undefined
        return problem && { status: problem.status, headers, body: error(JSONAPI, problem.status, STATUS_TEXT[problem.status]!, problem.detail, self) }
      }
      // A relationship's identifiers, with the related and self links Drupal writes.
      if (related === 'relationships' && relationName) {
        const relationship = member(resource.relationships, relationName)
        if (!relationship) return html404(path)
        if (hiddenFrom(langcode, resource, all)?.includes(relationName)) return { status: 403, headers, body: error(JSONAPI, 403, 'Forbidden', resource.type === 'user--user' && resource.id !== viewer.id ? `${UNRELATED} The 'access user profiles' permission is required.` : UNRELATED, via) }
        const bad = badInclude([resource])
        if (bad) return bad
        const revision = (resource.attributes as Record<string, unknown> | undefined)?.drupal_internal__vid ?? (resource.attributes as Record<string, unknown> | undefined)?.drupal_internal__revision_id
        // The request's language, and the default's when it named none, as Drupal writes it.
        const own = `${baseUrl}${prefix || defaultPrefix}${basePath}/${typePath(type)}/${id}`
        const document: Document = { jsonapi: JSONAPI, data: relationship.data, links: { related: { href: `${own}/${relationName}${revision !== undefined ? `?resourceVersion=id%3A${revision}` : ''}` }, self: { href: `${baseUrl}${prefix}${rest}` } } }
        return { status: 200, headers, body: relink(document) }
      }
      if (related) {
        const relationship = member(resource.relationships, related)
        if (!relationship) return html404(path)
        // A relationship the user may not read is Drupal's 403, not a missing route.
        if (hiddenFrom(langcode, resource, all)?.includes(related)) return { status: 403, headers, body: error(JSONAPI, 403, 'Forbidden', resource.type === 'user--user' && resource.id !== viewer.id ? `${UNRELATED} The 'access user profiles' permission is required.` : UNRELATED, via) }
        const identifiers = Array.isArray(relationship.data) ? relationship.data : relationship.data ? [relationship.data] : []
        const found: Resource[] = []
        const targets: Resource[] = []
        for (const identifier of identifiers) {
          const target = find(langcode, identifier)
          if (!target) continue
          found.push(target)
          // Each reference is asked on its own: another one may name the target's current revision.
          if (isWithheld(langcode, target) || (!all && (isStale(identifier, target) || !reachable(langcode, target)))) omitted.push(target)
          else targets.push(target)
        }
        const bad = badInclude(found)
        if (bad) return bad
        const data = Array.isArray(relationship.data) ? targets.map((target) => sparse(target, fields, langcode, all)) : targets[0] ? sparse(targets[0], fields, langcode, all) : null
        const document: Document = { jsonapi: JSONAPI, data, links: { self: { href: self } } }
        if (includes.length) withIncluded(document, include(langcode, targets, includes, fields, all, omitted))
        if (omitted.length && namesOmissions) document.meta = { omitted: omission(prefix, omitted) }
        return { status: 200, headers, body: relink(document) }
      }
      const bad = badInclude([resource])
      if (bad) return bad
      const document: Document = { jsonapi: JSONAPI, data: sparse(resource, fields, langcode, all), links: { self: { href: self } } }
      if (includes.length) withIncluded(document, include(langcode, [resource], includes, fields, all, omitted))
      if (omitted.length && namesOmissions) document.meta = { omitted: omission(prefix, omitted) }
      return { status: 200, headers, body: relink(document) }
    }

    // A collection.
    // Drupal names the request in the sorted form here, as it names a collection's self link.
    const refuse = (problem: PathError) => ({ status: problem.status, headers, body: error(JSONAPI, problem.status, STATUS_TEXT[problem.status]!, problem.detail, self) })
    let filter
    try {
      filter = parseFilter(query.filter)
    } catch (err) {
      if (err instanceof FilterError) return refuse({ status: 400, detail: err.message })
      throw err
    }
    const sort = typeof query.sort === 'string' ? query.sort.split(',').map((item) => item.trim()).filter(Boolean) : []
    const schema = pathSchema(langcode, all)
    if (dump.filters) {
      // Drupal resolves the filter's paths in the order the query names them, then the sort's.
      const paths = [...Object.values(filter.conditions), ...sort.map((item) => ({ path: item.replace(/^-/, ''), sorts: true }))]
      for (const { path, ...use } of paths) {
        const problem = checkPath(schema, type, path, use)
        if (problem) return refuse(problem)
      }
    } else {
      // A dump built before the filter probes: a field the visitor may not read is taken as one it may not filter by,
      // and only a path's first field is checked. A type with no resource to read its fields from takes any filter.
      const fieldNames = fieldsOf(langcode, type)
      for (const condition of Object.values(filter.conditions)) {
        const [head] = condition.path.split('.')
        const refused = refusedFilter(langcode, type, condition.path, all)
        if (refused) return refuse({ status: 403, detail: `The current user is not authorized to filter by the \`${refused.field}\` field, given in the path \`${refused.path}\`.` })
        if (head && fieldNames.size > 2 && !fieldNames.has(head)) return refuse({ status: 400, detail: `Invalid nested filtering. The field \`${head}\`, given in the path \`${condition.path}\`, does not exist.` })
      }
    }
    // A type whose entity query refuses JSON:API's offset, as Drupal Canvas's config entity query does, fails any page
    // past the default when the query runs: after the filters and sorts are checked, before anything is read.
    const offsetRefused = (query.page as Record<string, unknown> | undefined)?.offset !== undefined ? recorded('GET', path, 'page%5Boffset%5D=0') : undefined
    // A type whose list fails on the site itself fails whatever the query, and under every language but one that the
    // build got an answer in.
    const failed = [offsetRefused, answered('GET', path, '') ?? answered('GET', rest, '')].find((answer) => answer && answer.status >= 500)
    if (failed) {
      // JSON:API writes every error with a via link, so each one is pointed at this request. A server in front of
      // Drupal answers with a page of its own.
      const body = relink(failed.body) as { errors?: Array<{ links?: { via?: { href: string } } }> } | string | null
      if (body && typeof body === 'object' && Array.isArray(body.errors)) for (const { links } of body.errors) if (links?.via) links.via.href = via
      return { status: failed.status, headers: failed.headers, body }
    }
    const readAny = read(langcode)
    // Whether a path crosses into what the reader may not filter, or is not known to match, depends on the type and the path only, so it is
    // worked out once per request rather than once per resource.
    const crossing = new Map<string, boolean>()
    const crosses = (type: string, path: string[]): boolean => {
      const key = `${type} ${path.join('.')}`
      if (!crossing.has(key)) crossing.set(key, (!all && crossesUnfilterable(langcode, type, path)) || crossesHidden(schema, type, path))
      return crossing.get(key)!
    }
    // JSON:API's query guard answers a visitor's filter on a type no module lets a visitor filter with an empty list.
    const guarded = !all && Object.keys(filter.conditions).length > 0 && !!accessOf(langcode, type)?.unfilterable
    let matched = guarded ? [] : collection.filter((resource) => passes(resource, filter, readAny, (path) => crosses(resource.type, path)))
    if (sort.length) {
      const keys = sort.map((item) => ({ path: item.replace(/^-/, '').split('.'), direction: item.startsWith('-') ? -1 : 1 }))
      // Drupal's entity query groups a node's translations: an ascending sort reads the lowest value of any of them, a
      // descending one the highest, whatever language the list is in.
      // Its database sorts text whatever its case. Configuration is sorted by PHP, which puts capitals first.
      const sortable = (value: unknown): unknown => (typeof value === 'string' && !isConfig(type) ? value.toLowerCase() : value)
      const sortValue = (resource: Resource, path: string[], direction: number): unknown => {
        const values = Object.keys(dump.resources).map((code) => sortable(read(code)(find(code, resource) || resource, path)[0])).filter((value) => value !== undefined && value !== null)
        return values.reduce((best: unknown, value) => (best === undefined || compare(value, best) * direction < 0 ? value : best), undefined)
      }
      matched = [...matched].sort((a, b) => {
        for (const { path, direction } of keys) {
          const x = sortValue(a, path, direction)
          const y = sortValue(b, path, direction)
          const order = x === y ? 0 : x === undefined || x === null ? -1 : y === undefined || y === null ? 1 : compare(x, y)
          if (order) return order * direction
        }
        return 0
      })
    }
    const page = (query.page || {}) as Record<string, unknown>
    const offset = Math.max(0, Number(page.offset) || 0)
    const limit = Math.min(PAGE_LIMIT, Math.max(1, Number(page.limit) || PAGE_LIMIT))
    const readable = (resource: Resource): boolean => !isWithheld(langcode, resource) && (all || visible(langcode, resource))
    // A release with the fix for SA-CORE-2026-020 leaves out what the user may not view before it pages, for a list
    // that is filtered, or sorted by anything but its ID or UUID. A sort of a type it lets the reader filter none of is
    // paged first.
    const filtered = Object.keys(filter.conditions).length > 0
    const byIdOnly = sort.every((item) => /^-?(id|drupal_internal__(?!vid$|revision_id$)\w+)$/.test(item))
    const checkedFirst = quiet && !isConfig(type) && (filtered || (!byIdOnly && (all || !accessOf(langcode, type)?.unfilterable)))
    if (filtered || (quiet && !byIdOnly)) matched = matched.filter((resource) => !isUnlisted(resource))
    if (quiet && isConfig(type)) {
      // For configuration it asks each entity's access first, and keeps what passes that and is refused only once read.
      // The administrator's permission lets every one through.
      const late = idSet(accessOf(langcode, type)?.omitted || [])
      if (!all) matched = matched.filter((resource) => readable(resource) || late.has(resource.id))
    } else if (checkedFirst) {
      matched = matched.filter(readable)
    } else if (!all && dump.manifest.drupal.jsonapiDebug && accessOf(langcode, type)?.visible) {
      // The build could read what Drupal names as omitted. What it doesn't name, the entity type's query leaves out, as
      // Entity API's query access handler does for Commerce's stores, and Group for a group's content.
      const late = idSet(accessOf(langcode, type)?.omitted || [])
      matched = matched.filter((resource) => readable(resource) || late.has(resource.id))
    }
    // Configuration a visitor may see only the label of, as of a media type, counts only while the filter and the sort
    // name nothing but its label and UUID.
    if (quiet && !all && isConfig(type)) {
      const hidden = accessOf(langcode, type)?.hidden || []
      const shown = [...fieldsOf(langcode, type)].filter((name) => name !== 'id' && name !== 'type' && !hidden.includes(name))
      const named = [...Object.values(filter.conditions).map((condition) => condition.path), ...sort.map((item) => item.replace(/^-/, ''))].map((path) => path.split('.')[0]!)
      if (hidden.length && shown.length === 1 && named.some((name) => name !== 'id' && name !== shown[0])) matched = []
    }
    // Otherwise Drupal pages before it checks access, so a resource the user may not read takes its place in the page.
    // An older release reports it as omitted rather than served.
    const places = filtered || checkedFirst ? matched : withGaps(langcode, type, matched, sort)
    const page_ = places.slice(offset, offset + limit).filter((place): place is Resource => place !== undefined)
    const badInclude = includes.length ? refusedInclude(langcode, page_, includes, all) : undefined
    if (badInclude) return refuse(badInclude)
    const slice = page_.filter(readable)
    const omitted = page_.filter((resource) => !slice.includes(resource))
    const document: Document = { jsonapi: JSONAPI, data: slice.map((resource) => sparse(resource, fields, langcode, all)), links: { self: { href: self } } }
    if (includes.length) withIncluded(document, include(langcode, slice, includes, fields, all, omitted))
    if (omitted.length && namesOmissions) document.meta = { omitted: omission(prefix, omitted) }
    // Drupal keeps the request's parameters in their order, with page[offset] and page[limit] in page's place.
    const pageLink = (newOffset: number): { href: string } => ({ href: `${baseUrl}${prefix}${rest}?${pagedSearch(search, newOffset, limit)}` })
    if (offset + limit < places.length) document.links!.next = pageLink(offset + limit)
    if (offset > 0) {
      document.links!.first = pageLink(0)
      document.links!.prev = pageLink(Math.max(0, offset - limit))
    }
    return { status: 200, headers, body: relink(document) }
  }

  /** POST, PATCH and DELETE on JSON:API, as Drupal answers them. */
  const write = (upper: string, path: string, rest: string, prefix: string, langcode: string, session: Session, requestBody: string | undefined, via: string, all: boolean): { status: number, headers: Record<string, string>, body: unknown } => {
    const headers = { 'content-type': 'application/vnd.api+json' }
    const search = new URL(via).search.slice(1)
    const self = `${baseUrl}${prefix}${rest}${search ? `?${selfSearch(search)}` : ''}`
    // What was written is answered as a read of it would be: with the fields asked for, of those the account may read.
    const written = (resource: Resource): Resource => sparse(resource, parseQuery(search).fields as Record<string, unknown> | undefined, langcode, all)
    const forbidden = (detail: string, pointer?: string) => ({ status: 403, headers, body: error(JSONAPI, 403, 'Forbidden', detail, via, pointer ? { pointer } : undefined) })
    const segments = rest.slice(basePath.length + 1).split('/').filter(Boolean)
    const route = routes.match(segments)
    if (!route) return html404(path)
    const { type } = route
    // As for a read: past an id, only `relationships` takes a field after it.
    const [id, relation, name, ...beyond] = segments.slice(route.length)
    if (beyond.length || (name && relation !== 'relationships')) return html404(path)
    // A write is checked by the entity type and bundle in the type's name. A type a module renames, as Commerce API
    // does, names neither, so it is no entity type the mock writes.
    const [entityType = '', bundle = ''] = type.split('--')
    const writable = Boolean(bundle) && CONTENT_TYPES.has(entityType)
    if (!listed.has(type) && !store.get(dump.manifest.defaultLanguage, type)) return html404(path)
    // A relationship the resource does not have is no route, whatever the type.
    if (!writable && name && !member(find(langcode, { type, id: id! })?.relationships, name)) return html404(path)
    const allow = writable ? (id ? 'GET, PATCH, DELETE' : 'GET, POST') : 'GET'
    if (!writable) return { status: 405, headers, body: error(JSONAPI, 405, 'Method Not Allowed', `No route found for "${upper} ${via}": Method Not Allowed (Allow: ${allow}, HEAD)`, via) }
    let document: { data?: Record<string, unknown> | Array<Record<string, unknown>> | null } = {}
    // A DELETE on a relationship names the members to remove in its body.
    if (requestBody) {
      try {
        document = JSON.parse(requestBody) as typeof document
      } catch {
        return { status: 400, headers, body: error(JSONAPI, 400, 'Bad Request', 'Syntax error', via) }
      }
    }
    const data = (Array.isArray(document.data) ? undefined : document.data) as { id?: string, attributes?: Record<string, unknown>, relationships?: Record<string, { data: ResourceIdentifier | ResourceIdentifier[] | null }> } | undefined

    // A relationship of a resource: /relationships/<name>.
    if (id && relation === 'relationships' && name) {
      const resource = find(langcode, { type, id })
      if (!resource) return { status: 404, headers, body: error(JSONAPI, 404, 'Not Found', `The "entity" parameter was not converted for the path "${basePath}/${typePath(type)}/{entity}/relationships/${name}" (route name: "jsonapi.${type}.${name}.relationship.${upper.toLowerCase()}")`, via) }
      const relationship = member(resource.relationships, name)
      if (!relationship) return html404(path)
      const may = writes.canUpdate(session, resource)
      if (!may.allowed) return forbidden(may.detail)
      const closed = writes.refusedRelationship(session, resource, name)
      if (closed) return forbidden(closed)
      // A to-one relationship is replaced, never added to or taken from.
      if ((upper === 'POST' || upper === 'DELETE') && !Array.isArray(relationship.data)) return { status: 400, headers, body: error(JSONAPI, 400, 'Bad Request', 'Invalid body payload for the relationship.', via) }
      const given = Array.isArray(document.data) ? document.data as unknown as ResourceIdentifier[] : document.data ? [document.data as unknown as ResourceIdentifier] : []
      const current = Array.isArray(relationship.data) ? relationship.data : relationship.data ? [relationship.data] : []
      const updated = clone(resource)
      const target = updated.relationships![name]!
      if (upper === 'PATCH') target.data = writes.withMeta(Array.isArray(relationship.data) ? given : (given[0] ?? null))
      else if (upper === 'POST') target.data = writes.withMeta([...current, ...given.filter((item) => !current.some((held) => held.id === item.id))])
      else if (upper === 'DELETE') target.data = current.filter((item) => !given.some((gone) => gone.id === item.id))
      else return { status: 405, headers, body: error(JSONAPI, 405, 'Method Not Allowed', `No route found for "${upper} ${via}": Method Not Allowed (Allow: GET, PATCH, POST, DELETE, HEAD)`, via) }
      store.replace(langcode, type, updated)
      // An add answers with the relationship, as Drupal does; a replacement and a removal answer nothing.
      if (upper === 'POST') {
        const revision = (updated.attributes as Record<string, unknown> | undefined)?.drupal_internal__vid ?? (updated.attributes as Record<string, unknown> | undefined)?.drupal_internal__revision_id
        // The request's language, and the default's when it named none, as Drupal writes it.
        const own = `${baseUrl}${prefix || defaultPrefix}${basePath}/${typePath(type)}/${id}`
        return { status: 200, headers, body: relink({ jsonapi: JSONAPI, data: target.data, links: { related: { href: `${own}/${name}${revision !== undefined ? `?resourceVersion=id%3A${revision}` : ''}` }, self: { href: `${baseUrl}${prefix}${rest}` } } }) }
      }
      return { status: 204, headers: {}, body: '' }
    }
    if (id && relation) return html404(path)

    if (upper === 'POST') {
      if (id) return { status: 405, headers, body: error(JSONAPI, 405, 'Method Not Allowed', `No route found for "${upper} ${path}": Method Not Allowed (Allow: ${allow}, HEAD)`, via) }
      // Drupal's 403 on a refused POST says nothing in its detail.
      if (!writes.canCreate(session, entityType, bundle)) return forbidden(entityType === 'path_alias' ? "The 'administer url aliases' permission is required." : '')
      const attributes = data?.attributes || {}
      const relationships = data?.relationships || {}
      for (const field of [...Object.keys(attributes), ...Object.keys(relationships)]) {
        const refused = writes.refusedOnCreate(session, entityType, bundle, field)
        if (refused) return forbidden(refused.detail, refused.pointer)
      }
      const invalid = writes.validate(entityType, bundle, attributes, relationships)
      const move = 'moderation_state' in attributes ? writes.refusedTransition(session, entityType, bundle, undefined, attributes.moderation_state) : undefined
      if (move) invalid.push(move)
      if (invalid.length) return { status: 422, headers, body: { jsonapi: JSONAPI, errors: invalid.map((problem) => ({ title: problem.title, status: '422', detail: problem.detail, source: { pointer: problem.pointer } })) } }
      const created = writes.create(session, entityType, bundle, attributes, relationships as Record<string, NonNullable<Resource['relationships']>[string]>)
      const revision = (created.attributes as Record<string, unknown>).drupal_internal__vid ?? (created.attributes as Record<string, unknown>).drupal_internal__revision_id
      // Drupal names the prefix the request came through, and the new resource is in the default language whichever it was.
      // It is stored under the dump's placeholder origin, as the dump's own are, so a later rebase names the new one.
      const own = `${placeholder}${prefix || defaultPrefix}${basePath}/${typePath(type)}/${created.id}`
      created.links = { self: { href: revision !== undefined ? `${own}?resourceVersion=id%3A${revision}` : own }, ...(revision !== undefined ? { 'working-copy': { href: `${own}?resourceVersion=rel%3Aworking-copy` } } : {}) }
      // Every relationship carries its related and self links, as a stored resource does. Contact Storage's answer to a
      // message carries none, as its recording shows.
      const version = revision !== undefined ? `?resourceVersion=id%3A${revision}` : ''
      if (entityType !== 'contact_message') for (const [name, relationship] of Object.entries(created.relationships || {})) relationship.links = { related: { href: `${own}/${name}${version}` }, self: { href: `${own}/relationships/${name}${version}` } }
      if (entityType !== 'contact_message') store.add(dump.manifest.defaultLanguage, type, created)
      return { status: 201, headers: { ...headers, location: served(created.links.self!.href) }, body: relink({ jsonapi: JSONAPI, data: written(created), links: { self: { href: self } } }) }
    }

    if (!id) return { status: 405, headers, body: error(JSONAPI, 405, 'Method Not Allowed', `No route found for "${upper} ${path}": Method Not Allowed (Allow: ${allow}, HEAD)`, via) }
    const resource = find(langcode, { type, id })
    if (!resource || (!session.user && !visible(langcode, resource) && upper !== 'DELETE')) return { status: 404, headers, body: error(JSONAPI, 404, 'Not Found', `The "entity" parameter was not converted for the path "${basePath}/${typePath(type)}/{entity}" (route name: "jsonapi.${type}.individual.${upper.toLowerCase()}")`, via) }

    if (upper === 'DELETE') {
      const may = writes.canDelete(session, resource)
      if (!may.allowed) return forbidden(may.detail)
      if (langcode !== dump.manifest.defaultLanguage) return { status: 405, headers, body: error(JSONAPI, 405, 'Method Not Allowed', 'Deleting a resource object translation is not yet supported. See https://www.drupal.org/docs/8/modules/jsonapi/translations.', via) }
      // An entity goes with all its translations.
      for (const code of Object.keys(languages)) store.remove(code, type, id)
      return { status: 204, headers: {}, body: '' }
    }

    if (upper === 'PATCH') {
      // The resource's own URL, which a field refusal names.
      const own = `${baseUrl}${defaultPrefix}${basePath}/${typePath(type)}/${id}`
      if (data?.id && data.id !== id) return { status: 400, headers, body: error(JSONAPI, 400, 'Bad Request', `The selected entity (${id}) does not match the ID in the payload (${data.id}).`, via) }
      const may = writes.canUpdate(session, resource)
      if (!may.allowed) return forbidden(may.detail)
      // Both kinds of field are refused by one line of Drupal's: the error names the resource, not the request.
      const refusedBody = (refused: WriteError) => ({ status: 403, headers, body: error(JSONAPI, 403, 'Forbidden', refused.detail, own, refused.pointer ? { pointer: refused.pointer } : undefined) })
      const attributes = writes.stored(entityType, bundle, resource.attributes || {}, data?.attributes || {})
      const relationships = data?.relationships || {}
      for (const name of Object.keys(attributes)) {
        if (!hasOwn(resource.attributes || {}, name)) return { status: 422, headers, body: { jsonapi: JSONAPI, errors: [{ title: 'Unprocessable Content', status: '422', detail: `The attribute ${name} does not exist on the ${type} resource type.`, links: { via: { href: via } } }] } }
        // Drupal lets a field the user may not edit through when its value does not change.
        const refused = unchanged(resource.attributes?.[name], attributes[name]) ? undefined : writes.refusedField(session, resource, name)
        if (refused) return refusedBody(refused)
      }
      for (const name of Object.keys(relationships)) {
        if (!hasOwn(resource.relationships || {}, name)) return { status: 422, headers, body: { jsonapi: JSONAPI, errors: [{ title: 'Unprocessable Content', status: '422', detail: `The relationship ${name} does not exist on the ${type} resource type.`, source: { pointer: `/data/relationships/${name}` } }] } }
        const refused = unchanged(identifiers(resource.relationships?.[name]?.data), identifiers((relationships[name] as { data?: unknown } | undefined)?.data)) ? undefined : writes.refusedField(session, resource, name)
        if (refused) return refusedBody(refused)
      }
      const merged: Record<string, unknown> = { ...resource.attributes, ...attributes }
      const invalid = writes.validate(entityType, bundle, merged, { ...resource.relationships, ...relationships })
      const move = 'moderation_state' in attributes ? writes.refusedTransition(session, entityType, bundle, (resource.attributes as { moderation_state?: string } | undefined)?.moderation_state, attributes.moderation_state) : undefined
      if (move) invalid.push(move)
      if (invalid.length) return { status: 422, headers, body: { jsonapi: JSONAPI, errors: invalid.map((problem) => ({ title: problem.title, status: '422', detail: problem.detail, source: { pointer: problem.pointer } })) } }
      const updated: Resource = clone(resource)
      updated.attributes = merged
      if ('moderation_state' in attributes) {
        const published = writes.publishedFor(entityType, bundle, String(attributes.moderation_state))
        if (published !== undefined) updated.attributes.status = published
      }
      updated.relationships = { ...updated.relationships, ...Object.fromEntries(Object.entries(relationships).map(([name, value]) => [name, { ...(updated.relationships?.[name] || {}), data: writes.withMeta(value.data) }])) }
      const revisionKey = 'drupal_internal__vid' in merged ? 'drupal_internal__vid' : 'drupal_internal__revision_id' in merged ? 'drupal_internal__revision_id' : undefined
      if (revisionKey) updated.attributes[revisionKey] = store.nextId(dump.manifest.defaultLanguage, entityType, revisionKey)
      if ('changed' in merged) updated.attributes.changed = stampOf()
      if ('revision_timestamp' in merged) updated.attributes.revision_timestamp = stampOf()
      if (updated.relationships.revision_uid && session.user) updated.relationships.revision_uid = { ...updated.relationships.revision_uid, data: { type: 'user--user', id: session.user.id, meta: { drupal_internal__target_id: session.uid } } }
      // The stored link is under the placeholder origin, as the dump's are.
      if (updated.links?.self && revisionKey) updated.links = { ...updated.links, self: { href: `${placeholder}${defaultPrefix}${basePath}/${typePath(type)}/${id}?resourceVersion=id%3A${updated.attributes[revisionKey]}` } }
      // Every relationship's links name the revision too.
      if (revisionKey) {
        const version = `resourceVersion=id%3A${updated.attributes[revisionKey]}`
        for (const relationship of Object.values(updated.relationships)) {
          for (const link of Object.values(relationship.links || {})) if (link?.href) link.href = link.href.replace(/resourceVersion=id%3A\d+/, version)
        }
      }
      store.replace(langcode, type, updated)
      return { status: 200, headers, body: relink({ jsonapi: JSONAPI, data: written(updated), links: { self: { href: self } } }) }
    }
    return { status: 405, headers, body: error(JSONAPI, 405, 'Method Not Allowed', `No route found for "${upper} ${path}": Method Not Allowed (Allow: ${allow}, HEAD)`, via) }
  }

  const fetch: Drupal['fetch'] = async (input, init = {}) => {
    // `init` applies to a Request too, as it does in the browser's fetch.
    const request = new Request(input instanceof URL ? input.toString() : input, init)
    const requestHeaders: Record<string, string> = {}
    request.headers.forEach((value, name) => { requestHeaders[name] = value })
    const requestBody = request.method === 'GET' || request.method === 'HEAD' ? undefined : await request.text()
    const { status, headers, body } = handle(request.method, request.url, requestHeaders, requestBody)
    const text = typeof body === 'string' ? body : JSON.stringify(body)
    // A HEAD response carries no body, nor does a 204 or a 304.
    return new Response(request.method === 'HEAD' || status === 204 || status === 304 ? null : text, { status, statusText: STATUS_TEXT[status] ?? '', headers })
  }

  const drupal: Drupal = { fetch, handle, manifest: dump.manifest, tokenFor: (name, scopes) => identity.tokenFor(name, scopes), reset: () => { store.reset(); identity.reset(); canvas.reset() }, rebase: (url) => { baseUrl = withoutTrailingSlashes(url); served = relinker(placeholder, baseUrl) } }
  cacheableRequests.set(drupal, pageCacheable)
  answerLanguages.set(drupal, answersIn)
  return drupal
}
