/**
 * The proof that a recording only reads. It runs a whole one with every reading feature on, against a small Drupal over
 * HTTP, and judges it by what that Drupal received. The client's own word is not asked.
 */

import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Resource } from 'decoupled-drupal-mock'
import { afterEach, describe, expect, it } from 'vitest'
import { readAccounts } from '../src/authoring/account-access'
import { previewAs } from '../src/authoring/canvas-preview'
import { writeIdentities } from '../src/authoring/identities'
import type { AuthoringOptions } from '../src/authoring/options'
import { createSessions } from '../src/authoring/sessions'
import { runScripts } from '../src/authoring/write-scripts'
import { main } from '../src/cli'
import { createContext } from '../src/record/context'
import type { ClientSetup, RecordContext, RecordOptions } from '../src/record/context'
import { recordSite } from '../src/record/index'
import { ReadOnlyError } from '../src/site/errors'
import { closeServers, lines, serve } from './serve'
import type { Answer, Seen } from './serve'

afterEach(closeServers)

const ids = Array.from({ length: 9 }, (_, index) => `0000000${index}-0000-4000-8000-000000000000`)
const item = (type: string, index: number, attributes: Record<string, unknown> = {}, relationships: Resource['relationships'] = {}) => ({ type, id: ids[index]!, attributes, relationships })
const failure = (status: number, detail: string): Answer => ({ status, body: { errors: [{ status: String(status), detail }] } })
const list = (data: unknown[], next?: string, omitted?: string): Answer => ({ body: { data, links: next ? { next: { href: next } } : {}, ...(omitted ? { meta: { omitted: { links: { 'item--1': { href: omitted } } } } } : {}) } })
const OFFSET = 'array_slice(): Argument #2 ($offset) must be of type int, string given'

/** What each type of the site has. A type is read at its path below a language's `/jsonapi`. */
const TYPES: Record<string, unknown[]> = {
  'node--page': [item('node--page', 1, { drupal_internal__nid: 1, title: 'a', path: { alias: '/about' } }, { uid: { data: { type: 'user--user', id: ids[1]! } } }), item('node--page', 2, { drupal_internal__nid: 2, title: 'b' })],
  'taxonomy_term--tags': [item('taxonomy_term--tags', 1, { drupal_internal__tid: 7 })],
  'canvas_page--canvas_page': [item('canvas_page--canvas_page', 1, { drupal_internal__id: 3, path: { alias: '/canvas' } })],
  'menu--menu': [item('menu--menu', 1, { drupal_internal__id: 'main' })],
  'view--view': [item('view--view', 1, { drupal_internal__id: 'recipes', status: true, display: { default: {}, page_1: { display_plugin: 'page', display_options: { path: 'recipes' } } } }), item('view--view', 2, { drupal_internal__id: 'off', display: {} })],
  'file--file': ['a.png', 'missing.png'].map((name, index) => item('file--file', index, { uri: { url: `/sites/default/files/${name}` } })),
  'user--user': [item('user--user', 1, { name: 'editor' }), item('user--user', 2, { name: 'builder' })],
  'block--block': [item('block--block', 1), item('block--block', 2)],
  'node--order': [],
  'node--gone': [],
}

/** Answers a filter on a field, for each kind of answer the recording learns from. */
const filterOn = (field: string, admin: boolean): Answer => {
  if (field === 'title') return admin ? list([]) : failure(403, 'The current user is not authorized to filter by the `title` field.')
  if (field === 'path') return failure(400, 'The field is incomplete, it must end with one of the following specifiers: `alias`.')
  return field === 'path.alias' ? failure(500, '\'path\' not found') : list([])
}

/** Answers one type's collection, and what is below it. */
const typeAnswer = (type: string, prefix: string, rest: string, query: URLSearchParams, admin: boolean, reads: { blocks: number }): Answer => {
  const path = `${prefix}/jsonapi/${type.replace('--', '/')}`
  const all = TYPES[type]!
  if (type === 'user--user' && rest === ids[1]) return { body: { data: TYPES[type]![0] } }
  if (rest) return failure(403, 'The current user is not allowed to GET the selected resource. It is a draft.')
  if (type === 'node--gone') return failure(404, 'Gone.')
  const field = [...query.keys()].map((name) => /^filter\[(.+?)\]$/.exec(name)?.[1]).find(Boolean)
  if (field) return filterOn(field, admin)
  if (query.has('filter[decoupled_drupal_mock][condition][path]')) return list(all)
  // Canvas's query refuses an offset, so views are read by id.
  if (type === 'view--view') {
    if (query.has('page[offset]')) return failure(500, OFFSET)
    if (query.has('filter[after][condition][value]')) return list([])
    return query.has('sort') ? list(all) : list(all.slice(0, 1), `${path}?page%5Boffset%5D=1`)
  }
  // The pages of the blocks repeat one until they are read again.
  if (type === 'block--block' && query.get('page[offset]') === '1') return list([all[reads.blocks++ ? 1 : 0]])
  if (type === 'block--block') return list(all.slice(0, 1), `${path}?page%5Boffset%5D=1`)
  // A visitor reads one page, and nobody reads the resource that is omitted.
  return list(type === 'node--page' && !admin ? all.slice(0, 1) : all, undefined, type === 'node--page' ? `${path}/${ids[3]}` : undefined)
}

/** Answers what is no collection: the modules' routes, Canvas Headless and the files. */
const routeAnswer = (path: string): Answer | undefined => {
  if (path.startsWith('/canvas/')) return { body: { path } }
  if (path === '/session/token') return { headers: { 'content-type': 'text/plain', 'cache-control': 'no-cache, private' }, body: 'csrf' }
  if (path === '/sites/default/files/a.png') return { headers: { 'content-type': 'image/png' }, body: 'image' }
  if (path === '/old') return { status: 301, headers: { location: '/session/token' }, body: '' }
  return /\/(?:router\/translate-path|menu_items\/main|linkset|views\/recipes\/default|decoupled\/settings|carts|current-store)$/.test(path) ? { body: { data: null } } : undefined
}

/**
 * A Drupal with something for every reading feature. Each token it gives answers 20 reads. The third request gets a 429
 * and the sixth a 503. A write to it succeeds, so nothing but the client stops one.
 */
const drupal = () => {
  const uses = new Map<string, number>([['Bearer given', Infinity]])
  const reads = { blocks: 0 }
  let asked = 0
  return serve(({ method, url, headers }: Seen): Answer | undefined => {
    const { pathname, searchParams } = new URL(url, 'http://site.test')
    if (pathname === '/oauth/token') {
      uses.set(`Bearer t${uses.size}`, 20)
      return { body: { access_token: `t${uses.size - 1}` } }
    }
    if (pathname === '/user/login') return { headers: { 'set-cookie': 'SESS=1; path=/' }, body: { logout_token: 'out' } }
    if (method !== 'GET' && method !== 'HEAD') return { status: 201, body: {} }
    if (++asked === 3) return { status: 429, headers: { 'retry-after': '5' }, body: '' }
    if (asked === 6) return { status: 503, body: '' }
    const { authorization } = headers
    if (authorization) {
      const left = uses.get(authorization) ?? 0
      if (!left) return failure(401, 'The resource owner or authorization server denied the request.')
      uses.set(authorization, left - 1)
    }
    const [, prefix = '', path = ''] = /^(\/e[ns])?(\/.*)$/.exec(pathname)!
    if (path === '/jsonapi') {
      const links = Object.fromEntries([...Object.keys(TYPES), 'consumer--consumer'].map((type) => [type, { href: `${prefix}/jsonapi/${type.replace('--', '/')}` }]))
      return { headers: { 'cache-control': 'max-age=300, public' }, body: { links: { self: { href: 'x' }, ...links, 'current-store': { href: `${prefix}/jsonapi/current-store` } } } }
    }
    const [, entity, bundle, rest = ''] = /^\/jsonapi\/([^/]+)\/([^/]+)(?:\/(.+))?$/.exec(path) ?? []
    const type = `${entity}--${bundle}`
    return type in TYPES ? typeAnswer(type, prefix, rest, searchParams, !!authorization, reads) : routeAnswer(path)
  })
}

/** Every option of a recording but its credentials. The compiler refuses this when a new one is not switched on here. */
const everything = (baseUrl: string): Required<Omit<RecordOptions, 'auth'>> => {
  const dir = mkdtempSync(join(tmpdir(), 'read-only-'))
  return {
    baseUrl,
    out: join(dir, 'dump'),
    oracleOut: join(dir, 'oracle'),
    preset: 't',
    languages: { en: 'en', es: 'es' },
    defaultLanguage: 'en',
    drupal: { core: '11', profile: 'x', modules: {} },
    origin: 'https://drupal.test',
    oracle: ['/session/token', '/jsonapi/node/page/{node--page:1}?include=uid', '/jsonapi/node/page?sort=title'],
    politeness: { delayMs: 40, userAgent: 'recorder/1' },
    hiddenFields: true,
    sanitize: { types: { 'node--page': 'keep' }, users: { named: [9] }, fields: { 'node--page.title': 'fake' } },
    skipTypes: ['node--order'],
    limits: { 'taxonomy_term--*': { newest: 1 } },
    files: { mode: 'bundle', maxFileBytes: 1000 },
    routes: ['/jsonapi/carts?include=items', '/old'],
    exclude: ({ attributes }) => (attributes as { name?: string } | undefined)?.name === 'builder',
    phantomData: () => Promise.resolve({ title: 'phantom' }),
    negotiation: { interface: ['language-url'] },
    modulesUnknown: true,
    log: () => undefined,
  }
}

const auth = (base: string) => ({ tokenUrl: `${base}/oauth/token`, clientId: 'build', clientSecret: 'hush' })

/** The requests the guarantee does not allow. A form that asks for a token as the build is allowed, at its URL alone. */
const notAllowed = (seen: Seen[]): string[] => lines(seen.filter(({ method, url, body }) =>
  method !== 'GET' && method !== 'HEAD' && !(method === 'POST' && url === '/oauth/token' && body === 'grant_type=client_credentials&client_id=build&client_secret=hush')))

/** Records the whole site, and gives what the site received. */
const recordAll = async (options: (base: string) => Partial<RecordOptions>) => {
  const { base, seen } = await drupal()
  const waits: number[] = []
  const context = await createContext({ ...everything(base), ...options(base) }, { mode: 'read-only', sleep: async (ms) => { waits.push(ms) } })
  await recordSite(context)
  return { context, seen, waits }
}

/** What a request of each reading feature looks like, so a recording that skips one proves nothing about it. */
const FEATURES: Record<string, RegExp> = {
  'an index': /^GET \/es\/jsonapi$/,
  'the unprefixed index': /^GET \/jsonapi$/,
  'a collection': /^GET \/es\/jsonapi\/node\/page\?page%5Blimit%5D=50$/,
  'a collection by id': /^GET \/en\/jsonapi\/view\/view\?sort=id&.*filter%5Bafter%5D/,
  'a page read again': /^GET \/en\/jsonapi\/block\/block\?page%5Boffset%5D=1$/,
  'the offset probe': /^GET \/en\/jsonapi\/menu\/menu\?page%5Boffset%5D=0$/,
  'the guard probe': /^GET \/en\/jsonapi\/node\/page\?filter%5Bdecoupled_drupal_mock%5D/,
  'a filter': /^GET \/en\/jsonapi\/node\/page\?filter%5Btitle%5D=x$/,
  'a filter with a specifier': /^GET \/en\/jsonapi\/node\/page\?filter%5Bpath\.alias%5D=x$/,
  'a filter on a hidden field': /^GET \/en\/jsonapi\/user\/user\?filter%5Bmail%5D=decoupled_drupal_mock$/,
  'a wide filter on a hidden field': /^GET \/en\/jsonapi\/user\/user\?filter%5Bdecoupled_drupal_mock%5D%5Bcondition%5D%5Bpath%5D=mail&/,
  'a sort by a hidden field': /^GET \/en\/jsonapi\/user\/user\?sort=mail$/,
  'an account': /^GET \/en\/jsonapi\/user\/user\/[\w-]+$/,
  'an account the config names': /^GET \/en\/jsonapi\/user\/user\?filter%5Bdrupal_internal__uid%5D=9$/,
  'an index link to one resource': /^GET \/en\/jsonapi\/current-store$/,
  'a router lookup': /^GET \/router\/translate-path\?path=%2Fabout$/,
  'a router lookup under a prefix': /^GET \/es\/router\/translate-path\?path=/,
  'the menu items': /^GET \/en\/jsonapi\/menu_items\/main$/,
  'a linkset': /^GET \/en\/system\/menu\/main\/linkset$/,
  'a view': /^GET \/en\/jsonapi\/views\/recipes\/default$/,
  'the decoupled settings': /^GET \/en\/jsonapi\/decoupled\/settings$/,
  'the site data of Canvas': /^GET \/canvas\/api\/v0\/site-data$/,
  'a path of Canvas': /^GET \/canvas\/content-api\?requestUri=%2Fabout$/,
  'an entity of Canvas': /^GET \/canvas\/content-api\/entity\?type=canvas_page&id=3$/,
  'a path of the options': /^GET \/jsonapi\/carts\?include=items$/,
  'a redirect': /^GET \/old$/,
  'the session token': /^GET \/session\/token$/,
  'an oracle line': /^GET \/jsonapi\/node\/page\/[\w-]+\?include=uid$/,
  'the plain path of a refused oracle line': /^GET \/jsonapi\/node\/page\/[\w-]+$/,
  'a public file': /^GET \/sites\/default\/files\/a\.png$/,
}
const missed = (seen: Seen[]): string[] => Object.entries(FEATURES).filter(([, pattern]) => !lines(seen).some((line) => pattern.test(line))).map(([name]) => name)

describe('a read-only recording with everything on', () => {
  it('sends GETs and its own token requests, with the build\'s credentials', async () => {
    const { context, seen, waits } = await recordAll((base) => ({ auth: auth(base) }))
    expect(notAllowed(seen)).toEqual([])
    expect(missed(seen)).toEqual([])
    // Its tokens ran out, and each new one took one request more.
    expect(seen.filter(({ url }) => url === '/oauth/token').length).toBeGreaterThan(2)
    // A refusal is asked for by the resource, which only a build that knows of it can do.
    expect(lines(seen)).toContain(`GET /en/jsonapi/node/page/${ids[2]}`)
    expect(waits).toContain(5000)
    expect(waits).toContain(500)
    expect(seen.filter(({ headers }) => headers.cookie)).toEqual([])
    // The ledger agrees with the site, and holds neither the secret nor a token.
    const ledger = context.client.ledger()
    expect(ledger.reduce((sum, { count }) => sum + count, 0)).toBe(seen.length)
    expect(JSON.stringify(ledger)).not.toMatch(/hush|Bearer|\bt\d\b/)
  })

  it('sends GETs alone as a visitor, and no credentials', async () => {
    const { seen } = await recordAll(() => ({}))
    expect(new Set(seen.map(({ method }) => method))).toEqual(new Set(['GET']))
    expect(missed(seen)).toEqual([])
    expect(seen.filter(({ headers }) => headers.authorization || headers.cookie)).toEqual([])
  })

  it('sends GETs alone with a token it was given', async () => {
    const { seen } = await recordAll(() => ({ auth: { token: 'given' } }))
    expect(new Set(seen.map(({ method }) => method))).toEqual(new Set(['GET']))
    expect(missed(seen)).toEqual([])
    expect(new Set(seen.map(({ headers }) => headers.authorization))).toEqual(new Set([undefined, 'Bearer given']))
  })
})

describe('the record command with everything on', () => {
  /** Runs `record` as the command line does, with a config of every key it takes. */
  const runRecord = async (access: (base: string) => Record<string, unknown> = () => ({})) => {
    // Nobody reads one of the nodes, and `record` has no drush to read it with.
    const { base, seen } = await drupal()
    const { exclude: _exclude, phantomData: _phantomData, negotiation: _negotiation, log: _log, modulesUnknown: _modulesUnknown, oracle, preset, ...keys } = everything(base)
    const requests = `${keys.out}.txt`
    writeFileSync(requests, oracle.join('\n'))
    const config = `${keys.out}.json`
    writeFileSync(config, JSON.stringify({ ...keys, name: preset, requests, excludeUsers: ['builder'], ...access(base) }))
    const out: string[] = []
    const never = (): never => { throw new Error('called') }
    const code = await main(['record', config], {}, { stdout: (line) => out.push(line), stderr: (line) => out.push(line), drush: never, crawl: never, sleep: () => Promise.resolve() })
    return { code, seen, out }
  }
  const last = (seen: Seen[], tokens: number): string => `GET and HEAD requests: ${seen.length - tokens}. Token requests: ${tokens}.`

  it('sends GETs alone as a visitor, and no credentials', async () => {
    const { code, seen, out } = await runRecord()
    expect(code, out.join('\n')).toBe(0)
    expect(new Set(seen.map(({ method }) => method))).toEqual(new Set(['GET']))
    expect(seen.filter(({ headers }) => headers.authorization || headers.cookie)).toEqual([])
    expect(missed(seen)).toEqual([])
    expect(out.at(-1)).toBe(last(seen, 0))
  })

  it('sends GETs and its own token requests as an administrator, and prints no secret', async () => {
    const { code, seen, out } = await runRecord((base) => ({ access: { level: 'administrator', ...auth(base) } }))
    expect(code, out.join('\n')).toBe(0)
    expect(notAllowed(seen)).toEqual([])
    expect(seen.filter(({ headers }) => headers.cookie)).toEqual([])
    expect(missed(seen)).toEqual([])
    expect(out.at(-1)).toBe(last(seen, seen.filter(({ method }) => method === 'POST').length))
    expect(out.join('\n')).not.toMatch(/hush|Bearer|\bt\d\b/)
    expect(out).toContain(`  node--page: ${ids[3]} is omitted for every user and has no data, so Canvas Headless is not asked for it`)
    // The token is tried on the index before any content is read.
    const read = seen.findIndex(({ url }) => url.startsWith('/en/jsonapi/'))
    expect(seen.slice(0, read).filter(({ url, headers }) => url === '/en/jsonapi' && headers.authorization)).not.toEqual([])
  })

  it('sends GETs alone with a token it was given', async () => {
    const { code, seen, out } = await runRecord(() => ({ access: { level: 'administrator', token: 'given' } }))
    expect(code, out.join('\n')).toBe(0)
    expect(new Set(seen.map(({ method }) => method))).toEqual(new Set(['GET']))
    expect(new Set(seen.map(({ headers }) => headers.authorization))).toEqual(new Set([undefined, 'Bearer given']))
    expect(missed(seen)).toEqual([])
    expect(out.at(-1)).toBe(last(seen, 0))
    expect(out.join('\n')).not.toMatch(/Bearer|\bgiven\b/)
  })
})

describe('what writes or signs in', () => {
  const identities = {
    accounts: [{ name: 'editor', password: 'editor' }],
    consumers: [{ clientId: 'app', secret: 's', user: 'editor', grants: ['client_credentials' as const, 'password' as const] }],
  }
  const script = (method: string, as = 'anonymous') => [{ name: 's', as, steps: [{ method, path: '/jsonapi/node/page' }] }]
  const user = item('user--user', 1, { name: 'editor' })

  /** Each authoring option, and what runs it. The compiler refuses this when an option is added and not here. */
  const features: Record<keyof AuthoringOptions, Record<string, (context: RecordContext) => Promise<unknown>>> = {
    identities: { 'the password grant probe': (context) => writeIdentities(context, identities) },
    accountAccess: {
      'reading as an account': (context) => {
        context.languages.en = { resources: { 'user--user': [user] } } as unknown as RecordContext['languages'][string]
        return readAccounts(context, ['editor'], identities, createSessions(context.client))
      },
    },
    canvasPreview: { 'the Canvas preview': (context) => previewAs(context, 'editor', identities, createSessions(context.client)).signIn() },
    writes: {
      'a script that creates': (context) => runScripts(context, script('POST'), identities),
      'a script that changes': (context) => runScripts(context, script('PATCH'), identities),
      'a script that deletes': (context) => runScripts(context, script('DELETE'), identities),
      'a script with an account\'s token': (context) => runScripts(context, script('GET', 'editor'), identities),
    },
  }
  const cases = Object.values(features).flatMap((runs) => Object.entries(runs))

  /** A recording that has started, on a site that has forgotten the requests that took. */
  const started = async (mode: ClientSetup['mode']) => {
    const { base, seen } = await drupal()
    const context = await createContext({ ...everything(base), auth: auth(base) }, { mode, sleep: () => Promise.resolve() })
    seen.length = 0
    return { context, seen }
  }

  it.each(cases)('is refused before it leaves: %s', async (_, run) => {
    const { context, seen } = await started('read-only')
    await expect(run(context)).rejects.toBeInstanceOf(ReadOnlyError)
    expect(seen).toEqual([])
  })

  it.each(cases)('is seen by this proof when the client lets it through: %s', async (_, run) => {
    const { context, seen } = await started('authoring')
    await run(context).catch(() => undefined)
    expect(notAllowed(seen)).not.toEqual([])
  })

  it('is refused as a sign-in for an oracle line too', async () => {
    const { context, seen } = await started('read-only')
    const sessions = createSessions(context.client)
    context.options.oracle = ['@editor /jsonapi']
    await expect(recordSite(context, { cookieFor: async (name) => (await sessions.signIn(name, 'editor')).cookie })).rejects.toBeInstanceOf(ReadOnlyError)
    expect(notAllowed(seen)).toEqual([])
  })
})
