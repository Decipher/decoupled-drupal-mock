import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import type { Answer, RecordedWrite, WriteScript } from 'decoupled-drupal-mock/recorded-writes'
import type { Access, Document, Dump, Manifest, Recorded, Resource, TypeFilters } from 'decoupled-drupal-mock'
import { CACHE_HEADERS, CANVAS_BAD_REQUEST, CANVAS_NOT_FOUND, DUMP_FORMAT, isPublic, relinker, sortedSearch } from 'decoupled-drupal-mock'
import { KEPT_HEADERS, resolve } from 'decoupled-drupal-mock/recorded-writes'

export interface CrawlOptions {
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
  /** The accounts and consumers the mock signs in, written to the dump. The CLI creates them in the Drupal first. */
  identities?: NonNullable<Dump['identities']>
  /**
   * The accounts of `identities` to read the site as, by name. The build signs each one in with its password and keeps
   * what it may read, which anyone with the dump can read. An account not named here reads everything.
   */
  accountAccess?: string[]
  /** Write and sign-in scripts, run against the Drupal as their accounts and recorded for the engine's replay. */
  writes?: WriteScript[]
  /**
   * The account Canvas Headless previews as, one of `identities` with a password. The build signs it in, redeems a
   * preview assertion for a token, and records what the content API answers that token: the drafts an editor sees.
   */
  canvasPreview?: { account: string }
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

/** What `collect` gives for a type it could read none of, past a page the site cannot serve. No status says that. */
const UNREADABLE = -1
/** What `collect` gives for an index link that is no collection, such as Commerce API's `/jsonapi/current-store`. */
const SINGLE = -2
/** A JSON:API filter every resource passes, as a visitor asks it to learn whether the type may be filtered at all. */
const MATCH_ALL = 'filter%5Bdecoupled_drupal_mock%5D%5Bcondition%5D%5Bpath%5D=id&filter%5Bdecoupled_drupal_mock%5D%5Bcondition%5D%5Boperator%5D=IS%20NOT%20NULL'

const PLACEHOLDER = 'https://drupal.invalid'

/** The resource types the crawl leaves out: they hold secrets or vary per install. */
const SKIP = new Set(['consumer--consumer', 'oauth2_scope--oauth2_scope', 'oauth2_token_type--oauth2_token_type', 'action--action'])
/** Whether the build leaves a type out: Simple OAuth's tokens, whatever their bundle, hold each token's identifier. */
const skipped = (type: string): boolean => SKIP.has(type) || type.startsWith('oauth2_token--')

/** An oracle line's account, where it starts with `@name`, and its request. */
const askedAs = (line: string): [string | undefined, string] => /^(?:@(\S+)\s+)?(.+)$/.exec(line)!.slice(1) as [string | undefined, string]

/**
 * Whether a password grant's answer shows the grant installed. Only an answer that can come from the grant itself does:
 * anything else, such as a stale client secret or an error page, says nothing about it and stops the build.
 *
 * @param status - The answer's status.
 * @param text - The answer's body.
 * @param listed - Whether the client that asked lists the grant. Simple OAuth checks the grant before the client, so a
 *   client refused for not listing it shows the grant installed.
 * @returns Whether the grant is installed.
 * @throws {Error} When the answer says neither.
 */
export const passwordGrantInstalled = (status: number, text: string, listed = true): boolean => {
  let answer: { hint?: string, error?: string } | undefined
  try {
    answer = JSON.parse(text) as typeof answer
  } catch {
    // Named below.
  }
  if (answer?.hint === 'Grant type is not installed.' || answer?.error === 'unsupported_grant_type') return false
  if ((status >= 200 && status < 300) || answer?.error === 'invalid_grant') return true
  if (!listed && answer?.error === 'invalid_client') return true
  throw new Error(`The password grant probe got ${status}: ${text.slice(0, 200)}`)
}

export const crawl = async (options: CrawlOptions): Promise<Manifest> => {
  // Known before the crawl, which takes minutes.
  for (const [as] of (options.oracle || []).map(askedAs)) {
    if (as && options.identities?.accounts.find((account) => account.name === as)?.password === undefined) throw new Error(`The oracle asks as ${as}, which has no password in identities.`)
  }
  for (const name of options.accountAccess || []) {
    if (!options.auth) throw new Error(`accountAccess names ${name}, and a build without auth has no administrator's reading to hold an account's against.`)
    if (options.identities?.accounts.find((account) => account.name === name)?.password === undefined) throw new Error(`accountAccess names ${name}, which has no password in identities.`)
  }
  const base = options.baseUrl.replace(/\/+$/, '')
  const origin = (options.origin || PLACEHOLDER).replace(/\/+$/, '')
  const log = options.log || ((line: string) => console.log(line))
  // Every form the origin is written in, as a link or encoded in a query value.
  const relink = relinker(base, origin)
  /** A link as a path on the crawled site, whatever host the site wrote it with. */
  const basePath = new URL(base).pathname.replace(/\/+$/, '')
  const pathOf = (href: string): string => {
    const url = new URL(href, `${base}/`)
    return `${basePath && url.pathname.startsWith(basePath) ? url.pathname.slice(basePath.length) : url.pathname}${url.search}`
  }
  const files: Record<string, string> = {}

  // What an earlier build into this directory wrote and this one might not: the manifest refuses a file it does not list.
  // The manifest goes first, as a directory without one is no finished build, which is what a build that stops leaves.
  // `.unfinished` lists what such a build wrote, a file to a line, so that the next one can still remove it.
  const previous = join(options.out, 'manifest.json')
  const unfinished = join(options.out, '.unfinished')
  const written = [
    ...(existsSync(previous) ? Object.keys((JSON.parse(readFileSync(previous, 'utf8')) as Manifest).files) : []),
    ...(existsSync(unfinished) ? readFileSync(unfinished, 'utf8').split('\n').filter(Boolean) : []),
  ]
  mkdirSync(options.out, { recursive: true })
  writeFileSync(unfinished, written.map((file) => `${file}\n`).join(''))
  rmSync(previous, { force: true })
  for (const file of written) rmSync(join(options.out, file), { force: true })

  const writeBytes = (file: string, bytes: Buffer): void => {
    const path = join(options.out, file)
    mkdirSync(join(path, '..'), { recursive: true })
    appendFileSync(unfinished, `${file}\n`)
    writeFileSync(path, bytes)
    files[file] = createHash('sha256').update(bytes).digest('hex')
  }
  // The recordings live outside the dump: a consumer loads the dump, and only the engine's tests read these.
  const oracleOut = (options.oracleOut || `${options.out.replace(/\/+$/, '')}.oracle`).replace(/\/+$/, '')
  const oracleFiles: Record<string, string> = {}
  // A recording this build does not make would be replayed against a dump it was not made with.
  for (const file of ['reads.json.gz', 'writes.json.gz', 'graphql.json.gz']) rmSync(join(oracleOut, file), { force: true })
  const recordOracle = (file: string, body: unknown): void => {
    // A token is good for minutes, and the tests never read one: this keeps them out of a public repository anyway.
    const text = JSON.stringify(body, (key: string, value: unknown) => (typeof value === 'string' && /^(access_token|refresh_token|csrf_token|logout_token)$/.test(key) ? '<token>' : value))
    const bytes = gzipSync(Buffer.from(relink(text)), { level: 9 })
    mkdirSync(oracleOut, { recursive: true })
    writeFileSync(join(oracleOut, file), bytes)
    oracleFiles[file] = createHash('sha256').update(bytes).digest('hex')
  }
  const write = (file: string, body: unknown): void => {
    const text = relink(JSON.stringify(body))
    writeBytes(file, file.endsWith('.gz') ? gzipSync(Buffer.from(text), { level: 9 }) : Buffer.from(text))
  }

  let token: string | undefined
  if (options.auth) {
    const response = await fetch(options.auth.tokenUrl, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'client_credentials', client_id: options.auth.clientId, client_secret: options.auth.clientSecret, ...(options.auth.scope ? { scope: options.auth.scope } : {}) }) })
    const granted = await response.json() as { access_token?: string, error?: string, error_description?: string }
    if (!granted.access_token) throw new Error(`The token request failed: ${granted.error_description || granted.error || response.status}.`)
    token = granted.access_token
  }
  const authorized = (): Record<string, string> => (token ? { authorization: `Bearer ${token}` } : {})

  // `keep` names the headers kept beyond the content type, which only the oracle records.
  const get = async (path: string, headers: Record<string, string> = {}, keep: string[] = []): Promise<{ status: number, headers: Record<string, string>, body: unknown }> => {
    const url = path.startsWith('/') ? `${base}${path}` : `${base}/${path}`
    const response = await fetch(url, { headers: { accept: 'application/vnd.api+json, application/json;q=0.9, */*;q=0.8', ...headers } }).catch((err: unknown) => { throw new Error(`GET ${url}: ${(err as Error).message}`) })
    const text = await response.text()
    const type = response.headers.get('content-type') || ''
    const body: unknown = type.includes('json') ? JSON.parse(text) : text
    const kept = Object.fromEntries(keep.flatMap((name) => { const value = response.headers.get(name); return value === null ? [] : [[name, value]] }))
    return { status: response.status, headers: { 'content-type': type.split(';')[0]!.trim(), ...kept }, body }
  }

  /** A link that signs an account out holds its session's token, which is no use once the session ends. */
  const withoutToken = <T>(entry: T): T => JSON.parse(JSON.stringify(entry).replace(/([?&]token=)[\w-]{43}(?![\w-])/g, '$1token')) as T

  // A prefixed language's index is read before the default's. Drupal's dynamic page cache keeps a visitor's `/jsonapi`
  // without the language it was asked in, so after it `/es/jsonapi` answers with the English links.
  const indexOrder = Object.entries(options.languages).sort(([, a], [, b]) => Number(!a) - Number(!b))
  const indexPath = (prefix: string): string => `${prefix ? `/${prefix}` : ''}/jsonapi`
  // The cache headers the site sends with an answer its page cache may keep, and with one it never keeps: a visitor's
  // JSON:API index, the first one the crawl reads, and the session token. A site that sends no Cache-Control is no
  // Drupal's, so it records none.
  // The engine's own list, so what is recorded and what is replayed cannot drift apart.
  const CACHED: string[] = [...CACHE_HEADERS]
  const pairOf = (headers: Record<string, string>): Record<string, string> => Object.fromEntries(CACHED.flatMap((name) => (headers[name] ? [[name, headers[name]!]] : [])))
  const shared = pairOf((await get(indexPath(indexOrder[0]![1]), {}, CACHED)).headers)
  const cache = shared['cache-control'] ? { public: shared, private: pairOf((await get('/session/token', {}, CACHED)).headers) } : undefined
  /**
   * A recorded route keeps the cache headers it sends apart from the pair the engine replays it with, as Canvas's content
   * API varies by token. That is the public pair for an answer a visitor's page cache may keep, and the private one
   * for any other. A header the route did not send, which the pair has, is kept empty, so the replay sends none.
   */
  const apart = (entry: Recorded): Recorded => {
    const others = Object.entries(entry.headers).filter(([name]) => !CACHED.includes(name))
    if (!cache) return { ...entry, headers: Object.fromEntries(others) }
    const control = entry.headers['cache-control']
    const pair = entry.status < 500 && (control === undefined || isPublic(control)) ? cache.public : cache.private
    // Below 500, an answer with no Cache-Control of its own replays with the public pair, so one that took the private
    // pair keeps its Cache-Control even where it is the pair's.
    const own = CACHED.flatMap((name) => ((entry.headers[name] ?? '') !== (pair[name] ?? '') || (name === 'cache-control' && pair === cache.private && entry.status < 500) ? [[name, entry.headers[name] ?? '']] : []))
    return { ...entry, headers: Object.fromEntries([...others, ...own]) }
  }

  const recorded: Record<string, Recorded> = {}
  /** Every path recorded as a visitor gets it, which each account is asked for too. */
  const asked = new Set<string>()
  /** The ids of what the crawl excluded, so a recorded document listing one by id alone drops it too. */
  const excludedIds = new Set<string>()
  const excluded = (resource: Resource): boolean => excludedIds.has(`${resource.type}:${resource.id}`) || !!options.exclude?.(resource)
  /** A recorded JSON:API document without the excluded resources, such as the build's own user in a "who's new" view. */
  const scrub = (entry: Recorded): Recorded => {
    const body = entry.body as { data?: Resource[] | Resource | null, included?: Resource[], meta?: { count?: number } } | null
    if (!options.exclude || !body || typeof body !== 'object') return entry
    // One resource is read as a list of one. Any other body, such as a menu's linkset, is no JSON:API document.
    const single = !Array.isArray(body.data)
    if (single && !(body.data as Resource | null | undefined)?.type) return entry
    const data = [body.data as Resource[] | Resource].flat()
    // A kept resource names no excluded one in its relationships either.
    const gone = (identifier: { type: string, id: string }): boolean => excludedIds.has(`${identifier.type}:${identifier.id}`)
    const unlinked = (resource: Resource): Resource => {
      if (!resource.relationships) return resource
      const relationships = Object.fromEntries(Object.entries(resource.relationships).map(([name, relationship]) => {
        const { data } = relationship
        if (Array.isArray(data)) return [name, { ...relationship, data: data.filter((identifier) => !gone(identifier)) }]
        return [name, data && gone(data) ? { ...relationship, data: null } : relationship]
      }))
      return { ...resource, relationships }
    }
    const kept = data.filter((resource) => !excluded(resource)).map(unlinked)
    // What a document includes belongs to its one resource, so it goes with it.
    if (single && !kept.length) return { ...entry, body: { ...body, data: null, ...(body.included ? { included: [] } : {}) } }
    const meta = body.meta && typeof body.meta.count === 'number' ? { ...body.meta, count: body.meta.count - (data.length - kept.length) } : body.meta
    return { ...entry, body: { ...body, data: single ? kept[0] : kept, ...(body.included ? { included: body.included.filter((resource) => !excluded(resource)).map(unlinked) } : {}), ...(meta ? { meta } : {}) } }
  }
  /** Records a GET under its key, with a `#` marker for one asked with credentials a visitor's request does not carry. */
  const record = async (path: string, headers: Record<string, string> = {}, marker = ''): Promise<Recorded> => {
    const [pathname, search = ''] = path.split('?') as [string, string?]
    const key = `GET ${pathname}${search ? `?${sortedSearch(search)}` : ''}${marker}`
    const entry = apart(scrub(await get(path, headers, CACHED)))
    recorded[key] = entry
    if (!marker && !pathname.startsWith('/canvas/')) asked.add(path)
    return entry
  }

  /** How to sign out each session the build has open. Each gives its failure. */
  const sessions = new Set<() => Promise<string | undefined>>()
  /** Signs out every session, each even when another fails, and gives the failures. */
  const signOutAll = async (): Promise<string[]> => {
    const failures: string[] = []
    for (const signOut of [...sessions]) {
      const failure = await signOut()
      if (failure) failures.push(failure)
    }
    return failures
  }
  /**
   * Signs an account in with its password, as a browser does. The session is signed out however the crawl ends.
   *
   * @param name - The account.
   * @param password - Its password.
   * @returns The session's cookie, and how to sign it out before then, which gives the failure when Drupal refuses.
   */
  const signIn = async (name: string, password: string): Promise<{ cookie: string, signOut: () => Promise<string | undefined> }> => {
    const login = await fetch(`${base}/user/login?_format=json`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, pass: password }) })
    const cookie = (login.headers.get('set-cookie') || '').split(';')[0]!
    if (login.status !== 200 || !cookie) throw new Error(`${name} could not sign in: /user/login answered ${login.status}.`)
    // Drupal's logout takes the token login gives for it. The session's CSRF token is refused, and the session stays open.
    const logoutToken = (await login.json().catch(() => undefined) as { logout_token?: string } | undefined)?.logout_token
    if (!logoutToken) throw new Error(`/user/login gave ${name} no logout_token to sign out with, so its session stays open on the site.`)
    const signOut = async (): Promise<string | undefined> => {
      sessions.delete(signOut)
      try {
        const { status } = await fetch(`${base}/user/logout?_format=json&token=${encodeURIComponent(logoutToken)}`, { method: 'POST', headers: { cookie }, redirect: 'manual' })
        return status >= 400 ? `/user/logout answered ${status} to ${name}: the session would stay open.` : undefined
      } catch (err) {
        return `/user/logout failed for ${name}: ${(err as Error).message}`
      }
    }
    sessions.add(signOut)
    return { cookie, signOut }
  }

  /** Whether the site runs Canvas Headless, asked once: its content API answers the front page, where a site without it has no such route. */
  let canvas: boolean | undefined
  /** The preview token the content API's drafts are read with, from `canvasPreview`'s account. */
  let previewToken: string | undefined
  /**
   * Signs the preview account in with its password, mints a preview assertion for the front page and redeems it, as the
   * Canvas editor and a frontend's server do. The assertion's decoded claims are recorded, so the engine mints its own
   * with the same issuer, audience and renewal URL. Nothing signed is kept.
   */
  const previewSignIn = async (): Promise<string> => {
    const { account } = options.canvasPreview!
    const password = options.identities?.accounts.find((candidate) => candidate.name === account)?.password
    if (password === undefined) throw new Error(`canvasPreview names ${account}, which has no password in identities.`)
    const { cookie, signOut } = await signIn(account, password)
    const redeem = async (): Promise<string> => {
      const csrf = await (await fetch(`${base}/session/token`, { headers: { cookie } })).text()
      const minted = await fetch(`${base}/canvas-headless/assertion?path=%2F`, { method: 'POST', headers: { cookie, 'x-csrf-token': csrf, accept: 'application/json' } })
      if (minted.status !== 200) throw new Error(`/canvas-headless/assertion answered ${minted.status} to ${account}: does the account have "access canvas headless preview"?`)
      const assertion = (await minted.json() as { assertion: string }).assertion
      const [header, claims] = assertion.split('.').slice(0, 2).map((part) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as Record<string, unknown>)
      // Where the standalone renewal sends the editor: the frontend's draft route, which the site's settings name.
      const renewed = await fetch(`${base}/canvas-headless/renew?path=%2F`, { headers: { cookie }, redirect: 'manual' })
      const draftUrl = (renewed.headers.get('location') || '').split('?')[0]
      if (renewed.status !== 302 || !draftUrl) throw new Error(`/canvas-headless/renew answered ${renewed.status}: is a frontend set in canvas_headless.settings?`)
      recorded['POST /canvas-headless/assertion#claims'] = { status: 200, headers: { 'content-type': 'application/json' }, body: { header, claims, draftUrl } }
      const form = new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion, client_id: 'canvas_headless' })
      const redeemed = await fetch(`${base}/oauth/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body: form })
      const answer = await redeemed.json() as { access_token?: string, error_description?: string }
      if (!answer.access_token) throw new Error(`The preview assertion could not be redeemed: ${answer.error_description || redeemed.status}.`)
      return answer.access_token
    }
    try {
      // Signing out revokes the preview token, so the session stays open until the crawl is done with it.
      return await redeem()
    } catch (err) {
      // A session that gave no token is closed at once. Where that fails too, the log says so beside the failure thrown.
      const failure = await signOut()
      if (failure) log(failure)
      throw err
    }
  }
  /**
   * Canvas Headless's routes, as a visitor reads them: the content API for each path, the entity endpoint for each Canvas
   * page and node, and the site data. A path Canvas does not know answers one problem document, recorded once by a path no
   * site has, which the engine gives every path it has no recording of. A `requestUri` Canvas refuses is recorded once too.
   */
  const recordCanvas = async (paths: string[], resources: Record<string, Resource[]>): Promise<void> => {
    if (canvas === undefined) {
      const front = await get('/canvas/content-api?requestUri=/')
      canvas = front.status === 200 && !!front.headers['content-type']?.includes('json')
      if (!canvas) return
      log('Canvas Headless: the site data, a path no site has and a path that is not site-relative')
      await record('/canvas/api/v0/site-data')
      await record(`/canvas/content-api?requestUri=${encodeURIComponent(CANVAS_NOT_FOUND)}`)
      await record(`/canvas/content-api?requestUri=${encodeURIComponent(CANVAS_BAD_REQUEST)}`)
      if (options.canvasPreview) {
        log(`Canvas Headless: previews, as ${options.canvasPreview.account}`)
        previewToken = await previewSignIn()
        // A token Drupal does not know, answered as Canvas answers any request with one.
        recorded['GET /canvas/content-api#unauthorized'] = apart(await get('/canvas/content-api?requestUri=%2F', { authorization: 'Bearer decoupled.drupal.mock' }, CACHED))
      }
    }
    if (!canvas) return
    log(`Canvas Headless: ${paths.length} paths`)
    const entities = [
      ...(resources['canvas_page--canvas_page'] || []).map((page) => ['canvas_page', (page.attributes as { drupal_internal__id?: number }).drupal_internal__id] as const),
      ...Object.entries(resources).filter(([type]) => type.startsWith('node--')).flatMap(([, list]) => list.map((node) => ['node', (node.attributes as { drupal_internal__nid?: number }).drupal_internal__nid] as const)),
    ]
    const requests = [...paths.map((path) => `/canvas/content-api?requestUri=${encodeURIComponent(path)}`), ...entities.map(([type, id]) => `/canvas/content-api/entity?type=${type}&id=${String(id)}`)]
    for (const request of requests) {
      await record(request)
      if (!previewToken) continue
      // A preview token lives 900 seconds, and a crawl can outlast it. A refusal then is the lapsed token, not the draft.
      if ((await record(request, { authorization: `Bearer ${previewToken}` }, '#preview')).status !== 401) continue
      previewToken = await previewSignIn()
      const again = await record(request, { authorization: `Bearer ${previewToken}` }, '#preview')
      if (again.status === 401) throw new Error(`${request} refused a preview token issued a moment before, so it records no draft.`)
    }
  }

  /** What Drupal answers a filter on each field, per type. A path is the same in every language, so it is read once. */
  const filters: Record<string, TypeFilters> = {}
  /**
   * Asks Drupal for a filter on each field of a type, as a visitor and as the build. It keeps what the resources cannot
   * tell the engine: a field a visitor may not filter by, what a field must end with, and a path Drupal fails on. The
   * engine checks the rest of a path as Drupal's field resolver does.
   */
  const probeFilters = async (href: string, fields: Set<string>, listable: boolean): Promise<TypeFilters> => {
    const entry: TypeFilters = {}
    const ask = async (path: string, headers: Record<string, string>): Promise<{ status: number, detail: string }> => {
      const answer = await get(`${pathOf(href)}?filter%5B${encodeURIComponent(path)}%5D=x`, headers)
      return { status: answer.status, detail: String((answer.body as Document | undefined)?.errors?.[0]?.detail ?? '') }
    }
    // Drupal reads `id` on a content entity as a single-property field. A configuration entity takes anything below it.
    if ((await ask('id.decoupled_drupal_mock', authorized())).status === 200) entry.config = true
    for (const field of fields) {
      let answer = await ask(field, {})
      if (answer.status === 403 && listable) (entry.refused ??= []).push(field)
      if (answer.status === 403 && token) answer = await ask(field, authorized())
      if (answer.status >= 500) (entry.failures ??= {})[field] = answer.detail
      if (answer.status !== 400) continue
      if (answer.detail.endsWith('does not exist.')) (entry.missing ??= []).push(field)
      const listed = /it must end with one of the following specifiers: (.+)\.$/.exec(answer.detail)?.[1]
      if (!listed) continue
      const specifiers = [...listed.matchAll(/`([^`]+)`/g)].map((match) => match[1]!)
      ;(entry.specifiers ??= {})[field] = specifiers
      for (const specifier of specifiers) {
        const specified = await ask(`${field}.${specifier}`, authorized())
        if (specified.status >= 500) (entry.failures ??= {})[`${field}.${specifier}`] = specified.detail
      }
    }
    return entry
  }

  // Every language's index before anything else, in the order above.
  const indexes: Record<string, Awaited<ReturnType<typeof get>>> = {}
  for (const [langcode, prefix] of indexOrder) {
    indexes[langcode] = await get(indexPath(prefix))
  }

  const all: Record<string, Record<string, Resource[]>> = {}
  /** Reads what an account may read of each language, by its credentials. */
  const readers: Record<string, (headers: Record<string, string>) => Promise<Record<string, Access>>> = {}
  // Every session the crawl opens is signed out however it ends, as an open one keeps its token.
  try {
    for (const [langcode, prefix] of Object.entries(options.languages)) {
      const lang = prefix ? `/${prefix}` : ''
      log(`${langcode}: the index`)
      const index = indexes[langcode]!
      if (index.status !== 200) throw new Error(`${lang}/jsonapi answered ${index.status}.`)
      // An installer or a login page also answers 200, and an empty dump would look like a build.
      if (!(index.body as Document | undefined)?.links) throw new Error(`${lang}/jsonapi is not a JSON:API index: is Drupal installed, with JSON:API on?`)
      const links = ((index.body as Document).links || {}) as Record<string, { href: string } | null>
      // Following such a link would record one language as another.
      if (lang) {
        for (const [type, link] of Object.entries(links)) {
          if (type === 'self' || !link?.href) continue
          const path = pathOf(link.href)
          if (!path.startsWith(`${lang}/`)) throw new Error(`${lang}/jsonapi links ${type} to ${path}, outside ${langcode}. Rebuild Drupal's caches and build again.`)
        }
      }
      write(`index/${langcode}.json`, index.body)
      all[langcode] = {}
      const access: Record<string, Access> = {}
      /** Every type the administrator could list, the empty ones too, as an account may be refused one. */
      const listed: Record<string, Resource[]> = {}
      /** What Drupal reported as omitted on the administrator's crawl: resources no user reads. */
      const phantom: Record<string, Set<string>> = {}
      /** The attribute and relationship names a set of resources carries. */
      const fieldNames = (resources: Resource[]): Set<string> => new Set(resources.flatMap((resource) => [...Object.keys(resource.attributes || {}), ...Object.keys(resource.relationships || {})]))
      /** Whether a reader's filter that holds for every resource answers nothing: JSON:API's query guard, for a type no module lets them filter. */
      const unfilterable = async (href: string, headers: Record<string, string> = {}): Promise<boolean> => {
        const filtered = await get(`${pathOf(href)}?${MATCH_ALL}`, headers)
        const data = (filtered.body as { data?: unknown[] } | undefined)?.data
        return filtered.status === 200 && Array.isArray(data) && !data.length
      }
      /**
       * Every resource of a type, page by page, as the given user reads it. What Drupal reports as omitted, which it reads
       * into a page and does not serve, goes in `omitted`.
       */
      const collect = async (href: string, headers: Record<string, string>, omitted: Set<string>): Promise<Resource[] | number> => {
        const resources: Resource[] = []
        let next: string | undefined = `${pathOf(href)}?page%5Blimit%5D=50`
        let first = true
        let byId = false
        let reads = 1
        while (next) {
          let page = await get(next, headers, ['content-language'])
          // A server's failure is tried again; one that stays, or a later page refused, would leave a type half read.
          for (let attempt = 0; attempt < 2 && page.status >= 500; attempt++) page = await get(next, headers, ['content-language'])
          // Drupal translates configuration into the interface language. A site that ranks the account's own language
          // above the prefix, as Umami does, would answer the build in that language under every prefix. A visitor has
          // no language of its own, so one read in another language means the site detects it before the URL.
          const answered = page.headers['content-language']
          const advice = headers.authorization ? 'Give the account the build reads as no preferred language' : 'Put URL detection first in the site\'s language detection'
          // An account is read for what it may read, whatever language it reads it in.
          if (page.status === 200 && answered && answered !== langcode && !headers.cookie) throw new Error(`GET ${next} answered the build in ${answered}, not ${langcode}. ${advice}, and build again.`)
          // Drupal Canvas replaces the config entity query with one that cannot take JSON:API's offset, so a type past one
          // page is read in order of its id. Nothing readable so far means nothing the crawl could read of the rest.
          if (page.status >= 500 && !first && !byId && /array_slice/.test(JSON.stringify(page.body))) {
            if (!resources.length) return UNREADABLE
            byId = true
            resources.length = 0
            next = `${pathOf(href)}?sort=id&page%5Blimit%5D=50`
            continue
          }
          if (page.status >= 500 || (!first && page.status !== 200)) throw new Error(`GET ${next} answered ${page.status}: the build would hold part of ${href}.`)
          if (page.status !== 200) return page.status
          const document = page.body as Document
          if (!Array.isArray(document.data)) {
            if (!first) throw new Error(`GET ${next} answered no list: the build would hold part of ${href}.`)
            return SINGLE
          }
          first = false
          resources.push(...(document.data as Resource[]))
          const left = (document.meta?.omitted as { links?: Record<string, { href: string }> } | undefined)?.links || {}
          for (const [key, item] of Object.entries(left)) if (key !== 'help' && item?.href) omitted.add(item.href.split('/').pop()!)
          const link = document.links?.next
          next = link ? pathOf(link.href) : undefined
          if (byId) {
            const last = (document.data as Resource[]).at(-1)?.id
            next = last === undefined ? undefined : `${pathOf(href)}?sort=id&page%5Blimit%5D=50&filter%5Bafter%5D%5Bcondition%5D%5Bpath%5D=id&filter%5Bafter%5D%5Bcondition%5D%5Boperator%5D=%3E&filter%5Bafter%5D%5Bcondition%5D%5Bvalue%5D=${encodeURIComponent(last)}`
          }
          // Drupal lists configuration that the request has already loaded first, so two pages of a type can be cut from
          // two orders. A resource on both means another is on neither, and the dump would leave it out.
          const repeated = next ? 0 : resources.length - new Set(resources.map((resource) => resource.id)).size
          if (repeated) {
            const found = `${pathOf(href)}: its pages repeat ${repeated} of ${resources.length} resources`
            if (reads === 3) throw new Error(`${found}, so the build would leave others out. Build again once the site has settled.`)
            log(`  ${found}, so it is read again`)
            reads++
            resources.length = 0
            first = true
            byId = false
            next = `${pathOf(href)}?page%5Blimit%5D=50`
          }
        }
        // Read by uuid, kept in the order Drupal lists a configuration type unsorted: by name, as config storage lists them.
        if (byId) {
          const name = (resource: Resource): string => String((resource.attributes as { drupal_internal__id?: unknown } | undefined)?.drupal_internal__id ?? '')
          resources.sort((a, b) => (name(a) < name(b) ? -1 : name(a) > name(b) ? 1 : 0))
        }
        return resources
      }
      /**
       * What a reader may read of a type, against everything the administrator read of it, or nothing when it is all.
       *
       * @param href - The type's collection.
       * @param full - What the administrator read.
       * @param headers - The reader's credentials, or none for a visitor.
       */
      const accessTo = async (href: string, full: Resource[], headers: Record<string, string>): Promise<Access | undefined> => {
        const omitted = new Set<string>()
        const answer = await collect(href, headers, omitted)
        // A session that ended says nothing of what its account may read.
        if (answer === 401 && headers.cookie) throw new Error(`GET ${pathOf(href)} answered 401 to a signed-in account: its session ended before the build was done with it.`)
        if (typeof answer === 'number') return { forbidden: true }
        const entry: Access = {}
        const seen = answer.filter((resource) => !excluded(resource))
        const ids = new Set(seen.map((resource) => resource.id))
        const unseen = full.filter((resource) => !ids.has(resource.id))
        if (unseen.length) entry.visible = [...ids]
        // A field the administrator reads and the reader does not, such as revision_log.
        const names = fieldNames(seen)
        const hidden = [...fieldNames(full)].filter((name) => !names.has(name))
        if (hidden.length && seen.length) entry.hidden = hidden
        // A field the reader reads of some resources and not of others, such as an address its owner alone reads.
        const byId = new Map(full.map((resource) => [resource.id, resource]))
        for (const resource of seen) {
          const own = fieldNames([resource])
          const withheld = [...fieldNames([byId.get(resource.id) ?? resource])].filter((name) => !own.has(name) && !hidden.includes(name))
          if (withheld.length) (entry.withheld ??= {})[resource.id] = withheld
        }
        if (seen.length && await unfilterable(href, headers)) entry.unfilterable = true
        if (omitted.size) entry.omitted = [...omitted]
        // Why Drupal refuses each one, where it says. It refuses configuration of a type for one reason, so one is asked.
        const config = full.some((resource) => 'dependencies' in (resource.attributes || {}))
        const refusals: Record<string, string[]> = {}
        for (const { id } of config ? unseen.slice(0, 1) : unseen) {
          const refusal = await get(`${pathOf(href)}/${id}`, headers)
          const detail = (refusal.body as Document | undefined)?.errors?.[0]?.detail
          if (refusal.status === 403 && detail) (refusals[detail] ??= []).push(id)
        }
        const details = Object.keys(refusals)
        // One reason for all of them needs no list of them. The engine gives the bare refusal without being told.
        if (details.length === 1) refusals[details[0]!] = []
        delete refusals['The current user is not allowed to GET the selected resource.']
        if (Object.keys(refusals).length) entry.refusals = refusals
        return Object.keys(entry).length ? entry : undefined
      }
      /** The index's links that answer one resource, recorded once every type is read, so what is excluded is known. */
      const singles: string[] = []
      for (const [type, link] of Object.entries(links)) {
        if (type === 'self' || !link || skipped(type) || options.skipTypes?.includes(type)) continue
        const collected = await collect(link.href, authorized(), phantom[link.href] = new Set())
        // A token Drupal refuses, most often one that expired mid-crawl, would leave out every type read after it.
        if (collected === 401 && token) throw new Error(`GET ${link.href} answered 401 with the build's token: the build would leave ${type} out.`)
        // One resource, or none, is a route's answer and no type's: the engine would answer a type with a list.
        if (collected === SINGLE) {
          singles.push(pathOf(link.href))
          continue
        }
        if (typeof collected === 'number') {
          log(collected === UNREADABLE ? `  ${type}: nothing readable, and a second page the site cannot serve, left out` : `  ${type}: ${collected}, left out`)
          continue
        }
        const full = options.exclude ? collected.filter((resource) => !options.exclude!(resource)) : collected
        for (const resource of collected) if (!full.includes(resource)) excludedIds.add(`${resource.type}:${resource.id}`)
        // A build without a token read the type as a visitor, so its filter guard is learned from that read.
        if (!token && full.length && await unfilterable(link.href)) access[type] = { unfilterable: true }
        if (token) {
          // What a visitor may read of it.
          const entry = await accessTo(link.href, full, {})
          if (entry) access[type] = entry
          const ids = [...phantom[link.href]!]
          if (ids.length) {
            access[type] = { ...access[type], phantom: ids }
            // With its data in the dump, a phantom filters and sorts as Drupal's does, and is never served.
            for (const id of ids) {
              const attributes = await options.phantomData?.(type, id)
              // Without its data it still takes its place, and answers 403 by its id.
              full.push({ type, id, ...(attributes ? { attributes } : {}) })
              if (!attributes) log(`  ${type}: ${id} is omitted for every user and has no data, so no filter finds it`)
            }
          }
        }
        // A type a visitor may not list refuses every filter, which says nothing of its fields.
        if (langcode === options.defaultLanguage && full.length) filters[type] = await probeFilters(link.href, fieldNames(full), !access[type]?.forbidden)
        listed[type] = full
        if (full.length) {
          all[langcode]![type] = full
          write(`resources/${langcode}/${type}.json.gz`, full)
        }
        // A type whose entity query refuses JSON:API's offset, as Drupal Canvas's config entity query does, is recorded
        // refusing one, so the engine fails a page past the first where Drupal does.
        const offset = `${pathOf(link.href)}?page%5Boffset%5D=0`
        // A server's failure is tried again, as a collection's page is, so only one that stays is recorded.
        let probe = await get(offset, {}, CACHED)
        for (let attempt = 0; attempt < 2 && probe.status >= 500; attempt++) probe = await get(offset, {}, CACHED)
        const refusal = apart(scrub(probe))
        // Only JSON:API's own error is recorded, as the engine points its via link at each request. Anything else, such
        // as a proxy's page, is not Drupal's answer.
        const jsonapi = Array.isArray((refusal.body as { errors?: unknown } | null)?.errors)
        if (refusal.status >= 500 && jsonapi) {
          recorded[`GET ${offset}`] = refusal
          log(`  ${type}: refuses page[offset], answering ${refusal.status}`)
        } else if (refusal.status >= 500) log(`  ${type}: page[offset] answered ${refusal.status} without a JSON:API error, so nothing is recorded`)
      }
      for (const path of singles) await record(path)
      readers[langcode] = async (headers) => {
        const read: Record<string, Access> = {}
        for (const [type, resources] of Object.entries(listed)) {
          const { href } = links[type]!
          const entry = await accessTo(href, resources.filter((resource) => !phantom[href]?.has(resource.id)), headers)
          if (entry) read[type] = entry
          // Which of the fields a visitor may not filter by the account may not either.
          if (langcode !== options.defaultLanguage) continue
          for (const field of filters[type]?.refused || []) {
            if ((await get(`${pathOf(href)}?filter%5B${encodeURIComponent(field)}%5D=x`, headers)).status === 403) ((read[type] ??= {}).unsortable ??= []).push(field)
          }
        }
        return read
      }
      if (Object.keys(access).length) write(`access/${langcode}.json.gz`, access)
      if (langcode === options.defaultLanguage) write('filters.json.gz', filters)
      log(`${langcode}: ${Object.keys(all[langcode]!).length} types, ${Object.values(all[langcode]!).reduce((n, list) => n + list.length, 0)} resources, ${Object.keys(access).length} types with limited access`)

      // The default language also answers unprefixed, with the same index.
      if (langcode === options.defaultLanguage && lang) await record('/jsonapi')

      // Decoupled Router, for every resource's alias in this language, every node's and term's system path, and the front page.
      const aliases = Object.values(all[langcode]!).flat().map((resource) => (resource.attributes as { path?: { alias?: string | null } } | undefined)?.path?.alias).filter((alias): alias is string => !!alias)
      const nodes = Object.entries(all[langcode]!).filter(([type]) => type.startsWith('node--')).flatMap(([, list]) => list.map((node) => `/node/${String((node.attributes as { drupal_internal__nid?: number } | undefined)?.drupal_internal__nid)}`))
      const terms = Object.entries(all[langcode]!).filter(([type]) => type.startsWith('taxonomy_term--')).flatMap(([, list]) => list.map((term) => `/taxonomy/term/${String((term.attributes as { drupal_internal__tid?: number } | undefined)?.drupal_internal__tid)}`))
      // A Canvas page's own path, which Canvas answers with a redirect to its alias.
      const canvasPages = (all[langcode]!['canvas_page--canvas_page'] || []).map((page) => `/page/${String((page.attributes as { drupal_internal__id?: number } | undefined)?.drupal_internal__id)}`)
      // The path every alias stands for, as a module can hide the id it is made from: Commerce API does a product's.
      const aliased = (all[langcode]!['path_alias--path_alias'] || []).map((alias) => (alias.attributes as { path?: string } | undefined)?.path).filter((path): path is string => !!path)
      const systemPaths = [...nodes, ...terms, ...canvasPages, ...aliased]
      // The pages views give: every enabled page display with a path a client can ask for, such as /recipes.
      const viewPages = (all[langcode]!['view--view'] || []).flatMap((view) => {
        const attributes = view.attributes as { status?: boolean, display?: Record<string, { display_plugin?: string, display_options?: { path?: string } }> }
        if (!attributes.status) return []
        return Object.values(attributes.display || {}).map((display) => display.display_plugin === 'page' ? display.display_options?.path : undefined).filter((path): path is string => !!path && !path.includes('%') && !path.startsWith('admin/')).map((path) => `/${path}`)
      })
      const prefixed = [lang || '/', `${lang}/node`, ...aliases.map((alias) => `${lang}${alias}`), ...systemPaths.map((path) => `${lang}${path}`), ...viewPages.map((path) => `${lang}${path}`)]
      // The default language answers unprefixed too, as a client asks for `/` or `/node/1`.
      const unprefixed = langcode === options.defaultLanguage && lang ? ['/', '/node', ...aliases, ...systemPaths, ...viewPages] : []
      const paths = [...new Set([...prefixed, ...unprefixed])]
      log(`${langcode}: ${paths.length} router lookups`)
      for (const path of paths) await record(`/router/translate-path?path=${encodeURIComponent(path)}`)
      // Under a language's prefix the router answers in that language, asked for the path with its prefix or without.
      if (lang) {
        const own = [...new Set([...prefixed, ...prefixed.map((path) => path === lang ? '/' : path.slice(lang.length))])]
        log(`${langcode}: ${own.length} router lookups under ${lang}`)
        for (const path of own) await record(`${lang}/router/translate-path?path=${encodeURIComponent(path)}`)
      }

      // Canvas Headless resolves a path itself, so its content API is recorded for every path the router was asked.
      await recordCanvas(paths, all[langcode]!)

      // Menus, as JSON:API Menu Items and as linksets.
      for (const menu of all[langcode]!['menu--menu'] || []) {
        const id = String((menu.attributes as { drupal_internal__id?: string }).drupal_internal__id)
        await record(`${lang}/jsonapi/menu_items/${id}`)
        await record(`${lang}/system/menu/${id}/linkset`)
      }

      // Views, every display of every view, through JSON:API Views.
      for (const view of all[langcode]!['view--view'] || []) {
        const attributes = view.attributes as { drupal_internal__id?: string, display?: Record<string, unknown> }
        for (const display of Object.keys(attributes.display || {})) {
          const entry = await record(`${lang}/jsonapi/views/${attributes.drupal_internal__id}/${display}`)
          if (entry.status !== 200) delete recorded[`GET ${lang}/jsonapi/views/${attributes.drupal_internal__id}/${display}`]
        }
      }

      await record(`${lang}/jsonapi/decoupled/settings`)
    }
    for (const path of options.routes || []) await record(path)

    // What each account may read, once everything the administrator and a visitor read is known.
    const accounts: NonNullable<Dump['accounts']> = {}
    for (const name of options.accountAccess || []) {
      const user = all[options.defaultLanguage]?.['user--user']?.find((candidate) => (candidate.attributes as { name?: string } | undefined)?.name === name)
      if (!user) throw new Error(`accountAccess names ${name}, which is no user in the dump.`)
      const { cookie, signOut } = await signIn(name, options.identities!.accounts.find((account) => account.name === name)!.password!)
      const access: Record<string, Record<string, Access>> = {}
      for (const [langcode, read] of Object.entries(readers)) access[langcode] = await read({ cookie })
      accounts[user.id] = access
      let own = 0
      for (const path of asked) {
        const [pathname, search = ''] = path.split('?') as [string, string?]
        const key = `GET ${pathname}${search ? `?${sortedSearch(search)}` : ''}`
        const visitor = recorded[key]
        const answer = apart(scrub(withoutToken(await get(path, { cookie }, CACHED))))
        if (answer.status === 401 && visitor?.status !== 401) throw new Error(`GET ${path} answered 401 to ${name}: its session ended before the build was done with it.`)
        // A view's display that refuses is not recorded, for an account as for a visitor.
        if (visitor ? visitor.status !== 403 && visitor.status === answer.status && JSON.stringify(visitor.body) === JSON.stringify(answer.body) : answer.status !== 200) continue
        recorded[`${key}#${user.id}`] = answer
        own++
      }
      log(`${name}: ${Object.values(access).reduce((n, types) => n + Object.keys(types).length, 0)} types with limited access, ${own} routes answered apart from a visitor`)
      const failure = await signOut()
      if (failure) throw new Error(failure)
    }
    if (Object.keys(accounts).length) write('accounts.json.gz', accounts)
    // The session token is the whole of its answer, so no key names it for the recordings' replacer: it is masked by its
    // path, in the reads and in the writes alike.
    const isSessionToken = (request: string): boolean => request.split('?')[0] === '/session/token'

    // `{type:n}` is the nth resource of that type in the default language's dump.
    const resourceId = (type: string, index: number): string | undefined => all[options.defaultLanguage]?.[type]?.[index]?.id
    // The oracle: real queries with Drupal's real answers, for the engine's tests.
    if (options.oracle?.length) {
      const entries: Array<{ request: string, as?: string, status: number, headers: Record<string, string>, body: unknown }> = []
      const cookies = new Map<string, string>()
      for (const line of options.oracle) {
        // `@name` before a path asks for it as that account.
        const [as, request] = askedAs(line)
        const resolved = resolve(request, [], resourceId)
        if (as && !cookies.has(as)) {
          cookies.set(as, (await signIn(as, options.identities!.accounts.find((candidate) => candidate.name === as)!.password!)).cookie)
        }
        // Drupal names the language it answered in, and how long a cache may keep the answer, which the oracle holds the
        // engine to.
        const entry = withoutToken(await get(resolved, as ? { cookie: cookies.get(as)! } : {}, ['content-language', ...CACHED]))
        entries.push({ request: resolved, ...(as ? { as } : {}), ...entry, ...(isSessionToken(resolved) ? { body: '<token>' } : {}) })
        if (as) continue
        // A type that refuses reads is recorded by its path, so the engine refuses it as Drupal does. A query refused
        // for what it asks, such as a filter on a field, says nothing of the plain path, so that is asked too.
        if (entry.status === 403 || entry.status === 405) {
          const [pathname, search] = resolved.split('?') as [string, string?]
          // The language stays with the oracle's read, which is the one the engine names it from.
          const plain = apart(search ? await get(pathname, {}, CACHED) : { ...entry, headers: Object.fromEntries(Object.entries(entry.headers).filter(([name]) => name !== 'content-language')) })
          if (plain.status === 403 || plain.status === 405) recorded[`GET ${pathname}`] = recorded[`GET ${pathname}`] || plain
        }
      }
      recordOracle('reads.json.gz', entries)
      log(`${entries.length} oracle entries`)
    }
    write('recorded/routes.json.gz', recorded)

    // The public files the content names, so a frontend against the server gets its images. Each is kept under
    // `files/` at its path below Drupal's public files directory.
    const publicFiles = new Set<string>()
    for (const resources of Object.values(all)) {
      for (const file of resources['file--file'] || []) {
        const url = (file.attributes as { uri?: { url?: string } } | undefined)?.uri?.url
        if (url && url.startsWith('/sites/default/files/')) publicFiles.add(url)
      }
    }
    for (const url of publicFiles) {
      // Drupal writes a name into a URL encoded, and the server looks for the name itself.
      const name = decodeURIComponent(url.slice('/sites/default/files/'.length))
      // Windows takes a backslash for a separator too.
      if (name.split(/[\\/]/).includes('..')) { log(`  file ${url}: outside the public files, left out`); continue }
      let response: Response
      try {
        response = await fetch(`${base}${url}`)
      } catch (error) {
        log(`  file ${url}: ${(error as Error).message}, left out`)
        continue
      }
      if (!response.ok) { log(`  file ${url}: ${response.status}, left out`); continue }
      writeBytes(`files/${name}`, Buffer.from(await response.arrayBuffer()))
    }
    log(`${publicFiles.size} public files kept`)

    // The scripts: each step as its account, every answer recorded, and what they created deleted afterwards.
    if (options.writes?.length) {
      const identities = options.identities
      const tokenFor = async (name: string): Promise<string | undefined> => {
        if (name === 'anonymous') return undefined
        const consumer = identities?.consumers.find((candidate) => candidate.user === name && candidate.grants.includes('client_credentials'))
        if (!consumer) throw new Error(`No consumer with the client credentials grant acts as "${name}".`)
        const scope = Object.keys(consumer.scopes || {})[0]
        const response = await fetch(`${base}/oauth/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'client_credentials', client_id: consumer.clientId, ...(consumer.secret ? { client_secret: consumer.secret } : {}), ...(scope ? { scope } : {}) }) })
        const granted = await response.json() as { access_token?: string }
        if (!granted.access_token) throw new Error(`No token for "${name}".`)
        return granted.access_token
      }
      const recorded: RecordedWrite[] = []
      /** What a script left in the Drupal, deleted before the next one reads it. A refusal stops the build: the site would keep it. */
      const clean = async (created: string[]): Promise<void> => {
        for (const path of created) {
          const response = await fetch(`${base}${path}`, { method: 'DELETE', headers: { ...authorized() } })
          log(`  cleaned up ${path}: ${response.status}`)
          if (response.status !== 204 && response.status !== 404) throw new Error(`DELETE ${path} answered ${response.status}: the script's content is still in the Drupal.`)
        }
      }
      for (const script of options.writes) {
        const answers: Answer[] = []
        const tokens = new Map<string, string | undefined>()
        const created: string[] = []
        try {
          for (const step of script.steps) {
            const as = step.as || script.as
            if (!tokens.has(as)) tokens.set(as, await tokenFor(as))
            const resolved = resolve(step, answers, resourceId)
            const headers: Record<string, string> = { accept: 'application/vnd.api+json, application/json;q=0.9, */*;q=0.8' }
            const bearer = resolved.bearer ?? tokens.get(as)
            if (bearer) headers.authorization = `Bearer ${bearer}`
            let body: string | undefined
            if (resolved.form) { headers['content-type'] = 'application/x-www-form-urlencoded'; body = new URLSearchParams(resolved.form).toString() }
            else if (resolved.json !== undefined) { headers['content-type'] = 'application/json'; body = JSON.stringify(resolved.json) }
            else if (resolved.body !== undefined) { headers['content-type'] = 'application/vnd.api+json'; body = JSON.stringify(resolved.body) }
            const response = await fetch(`${base}${resolved.path}`, { method: resolved.method, headers, ...(body !== undefined ? { body } : {}), redirect: 'manual' })
            const text = await response.text()
            const type = response.headers.get('content-type') || ''
            const answer: Answer = { status: response.status, headers: Object.fromEntries(KEPT_HEADERS.map((name) => [name, response.headers.get(name)]).filter(([, value]) => value).map(([name, value]) => [name, name === 'content-type' ? String(value).split(';')[0]!.trim() : String(value)])), body: type.includes('json') && text ? JSON.parse(text) : text }
            answers.push(answer)
            if (response.status === 201 && answer.headers.location) created.push(pathOf(answer.headers.location).split('?')[0]!)
          }
        } finally {
          await clean(created)
        }
        // The script's later steps have read the real token already.
        recorded.push({ ...script, answers: answers.map((answer, index) => (isSessionToken(script.steps[index]?.path || '') ? { ...answer, body: '<token>' } : answer)) })
        log(`script "${script.name}": ${answers.map((answer) => answer.status).join(' ')}`)
      }
      recordOracle('writes.json.gz', recorded)
    }

    if (options.identities) {
      // Simple OAuth 6 ships the password grant as its own module: a grant the Drupal refuses as not installed is recorded as such.
      // It checks the grant before the client, so a client that does not list the grant can still ask whether it is there.
      const listing = options.identities.consumers.find((candidate) => candidate.grants.includes('password'))
      const consumer = listing || options.identities.consumers[0]
      const account = options.identities.accounts.find((candidate) => candidate.password !== undefined)
      // With no client to ask, the build says nothing about the grant it did not check.
      let passwordGrant = options.identities.passwordGrant
      if (consumer) {
        const response = await fetch(`${base}/oauth/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'password', client_id: consumer.clientId, ...(consumer.secret ? { client_secret: consumer.secret } : {}), username: account?.name || 'decoupled-drupal-mock', password: account?.password || 'decoupled-drupal-mock' }) })
        passwordGrant = passwordGrantInstalled(response.status, await response.text(), !!listing)
        log(`the password grant is ${passwordGrant ? 'installed' : 'not installed'}`)
      }
      write('identities.json', { ...options.identities, ...(passwordGrant === undefined ? {} : { passwordGrant }) })
    }

  } catch (err) {
    for (const failure of await signOutAll()) log(failure)
    throw err
  }
  const failures = await signOutAll()
  if (failures.length) throw new Error(failures.join(' '))
  const manifest: Manifest = {
    preset: options.preset,
    format: DUMP_FORMAT,
    drupal: options.drupal,
    built: new Date().toISOString(),
    origin,
    languages: options.languages,
    defaultLanguage: options.defaultLanguage,
    ...(options.negotiation ? { negotiation: options.negotiation } : {}),
    files,
    ...(cache ? { cache } : {}),
    ...(Object.keys(oracleFiles).length ? { oracle: oracleFiles } : {}),
  }
  writeFileSync(join(options.out, 'manifest.json'), JSON.stringify(manifest, null, 2))
  rmSync(unfinished)
  return manifest
}
