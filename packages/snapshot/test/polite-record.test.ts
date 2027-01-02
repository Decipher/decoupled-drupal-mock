/** The `record` command and what spares a site: its defaults, its stops, and what it leaves out. */

import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { createDrupal } from 'decoupled-drupal-mock'
import type { Recorded } from 'decoupled-drupal-mock'
import { loadDump } from 'decoupled-drupal-mock/node'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { main } from '../src/cli'
import { checkValues } from '../src/config/values'
import { crawl } from '../src/crawl'
import type * as deadline from '../src/site/deadline'
import { closeServers, lines, serve as listen } from './serve'
import type { Answer, Seen } from './serve'

/** The requests whose time has not begun, each as what begins it. */
const waiting = vi.hoisted(() => new Set<() => void>())
// A request's time begins when the server holds its answer back. From when it is sent, a busy machine could be too slow
// with the other answers. `polite-client.test.ts` holds that it begins there.
vi.mock('../src/site/deadline', async (original) => {
  const real = await original<typeof deadline>()
  const startDeadline: typeof real.startDeadline = (ms) => {
    const over = new AbortController()
    let begun: deadline.Deadline | undefined
    const begin = (): void => {
      waiting.delete(begin)
      const { signal } = begun = real.startDeadline(ms)
      signal.addEventListener('abort', () => { over.abort(signal.reason) })
    }
    waiting.add(begin)
    return { signal: over.signal, met: () => { waiting.delete(begin); begun?.met() } }
  }
  return { ...real, startDeadline }
})
const serve: typeof listen = (answer) => listen((request) => {
  const given = answer(request)
  if (given?.hangs) for (const begin of waiting) begin()
  return given
})

afterEach(() => {
  vi.restoreAllMocks()
  closeServers()
  waiting.clear()
})

/** The names of the files as the site has them, for a test that is about something else. */
const realNames = { sanitize: { files: { hashNames: false } } }
const never = (): never => { throw new Error('called') }
const read = (dir: string, file: string): unknown => JSON.parse((file.endsWith('.gz') ? gunzipSync(readFileSync(join(dir, file))) : readFileSync(join(dir, file))).toString('utf8'))

/** Runs `record` with a config. */
const record = async (config: Record<string, unknown>, dir = mkdtempSync(join(tmpdir(), 'polite-'))) => {
  const lines: string[] = []
  const errors: string[] = []
  const waits: number[] = []
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ name: 'p', out: join(dir, 'dump'), ...(config.requests || config.oracleFile ? { oracleOut: join(dir, 'oracle') } : {}), languages: { en: '' }, defaultLanguage: 'en', drupal: { core: '11.0.0', profile: 'minimal', modules: {} }, ...config }))
  const code = await main(['record', join(dir, 'config.json')], {}, { stdout: (line) => lines.push(line), stderr: (line) => errors.push(line), sleep: async (ms) => { waits.push(ms) }, drush: never, crawl: never })
  return { code, out: lines, err: errors, waits, dir, dump: join(dir, 'dump') }
}

const ann = { type: 'user--user', id: 'ann', attributes: { name: 'ann' }, links: { self: { href: '/jsonapi/user/user/ann' } } }
const by = { data: { type: 'user--user', id: 'ann', meta: { drupal_internal__target_id: 3 } }, links: { related: { href: '/jsonapi/node/page/a/uid' } } }
const page = (id: string, more: Record<string, unknown> = {}) => ({ type: 'node--page', id, attributes: { title: id }, relationships: { uid: by, tags: { data: [] }, parent: { data: null } }, ...more })
const file = (id: string) => ({ type: 'file--file', id, attributes: { uri: { url: `/sites/default/files/${id}.png` } } })

/** Answers what a small site has. A language's prefix is taken off first. */
const small = ({ url }: Seen, more: Record<string, Answer> = {}): Answer | undefined => {
  const path = url.replace(/^\/es(?=\/)/, '')
  const lang = url === path ? '' : '/es'
  const answers: Record<string, Answer> = {
    '/jsonapi': { headers: { 'cache-control': 'max-age=60, public' }, body: { links: Object.fromEntries(['node/page', 'user/user', 'file/file'].map((name) => [name.replace('/', '--'), { href: `${lang}/jsonapi/${name}` }])) } },
    '/jsonapi/node/page': { body: { data: [page('a'), page('b')] } },
    '/jsonapi/user/user': { body: { data: [ann] } },
    '/jsonapi/user/user/ann': { body: { data: ann } },
    '/jsonapi/node/page/a/uid': { body: { data: ann } },
    '/jsonapi/node/page/gone/uid': { body: { data: ann } },
    '/jsonapi/node/page/a/relationships/uid': { body: { data: by.data, links: {} } },
    '/jsonapi/file/file': { body: { data: [file('a'), file('b')] } },
    ...more,
  }
  return answers[path] ?? answers[path.split('?')[0]!]
}
const site = (more: Record<string, Answer> = {}) => serve((request) => small(request, more))

describe('a site that may be production', () => {
  /** Answers every request of the global `fetch`, as no test may reach a host. */
  const fake = (answer: (url: string, count: number) => Response) => {
    const seen: Array<{ url: string, agent: string | null }> = []
    vi.spyOn(globalThis, 'fetch').mockImplementation((url, init) => {
      seen.push({ url: String(url), agent: new Headers(init?.headers).get('user-agent') })
      return Promise.resolve(answer(String(url), seen.length))
    })
    return seen
  }
  const baseUrl = 'https://www.example.org'
  const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'public' } })

  it.each([
    ['a visitor', {}],
    ['an administrator', { access: { level: 'administrator', token: 'given' }, allowProduction: true }],
  ])('is read by %s with a wait, once for each URL and up to the first 503', async (_, access) => {
    const seen = fake((_url, count) => (count > 2 ? json({}, 503) : json({ links: {} })))
    const { code, out, err, waits } = await record({ site: baseUrl, ...access })
    expect(code).toBe(2)
    expect(seen).toHaveLength(3)
    expect(waits).toEqual([250, 250])
    expect(out.slice(1, 3)).toEqual([
      'This run stops at the first 503, or when 3 requests in a row fail and the site no longer answers what it had, or at 5 answers in a row slower than 3000 ms.',
      expect.stringMatching(/^Each URL is asked for once.*a collection that changes while it is read goes unnoticed/),
    ])
    expect(err.at(-1)).toMatch(/^Stopped by `politeness.stopOn503`/)
    expect(seen.map(({ agent }) => agent)).toEqual(Array(3).fill(expect.stringMatching(/^decoupled-drupal-mock-snapshot\/\d+\.\d+\.\d+/)))
  })

  it('is read as the config says where it says so', async () => {
    const seen = fake((_url, count) => (count === 2 ? json({}, 503) : json({ links: {} })))
    const { code, out, waits } = await record({ site: baseUrl, politeness: { delayMs: 0, stopOn503: false, stopAfterErrors: 0, stopAfterSlow: 0, askOnce: false, userAgent: 'someone/2 (+https://example.org)' } })
    expect(code).toBe(0)
    expect(waits).toEqual([500])
    expect(out.join()).not.toMatch(/This run stops|asked for once/)
    expect(seen[0]!.agent).toBe('someone/2 (+https://example.org)')
  })
})

describe('a site that is a copy', () => {
  it('is read with no rule of its own', async () => {
    const { base, seen } = await site()
    const { code, out, waits } = await record({ site: base })
    expect(code).toBe(0)
    expect(waits).toEqual([])
    expect(out.join()).not.toMatch(/This run stops|asked for once|Not sent/)
    expect(out.at(-1)).toBe(`GET and HEAD requests: ${seen.length}. Token requests: 0.`)
    expect(out.at(-5)).toMatch(new RegExp(`^Requests in all: ${seen.length}\\. Answers: 2xx `))
  })
})

describe('a run with a cap', () => {
  it('sends that many requests, prints what they cost, exits 4 and writes nothing', async () => {
    const { base, seen } = await site()
    const { code, out, err, dir, dump } = await record({ site: base, politeness: { maxRequests: 7 } })
    expect(code).toBe(4)
    expect(seen).toHaveLength(7)
    expect(out).toContain('This run stops before request 8.')
    expect(out.join('\n')).toMatch(/Requests in all: 7\./)
    expect(err).toEqual([expect.stringMatching(/^Stopped by `politeness.maxRequests`: 7 requests were sent/)])
    expect(existsSync(dump) || existsSync(join(dir, 'oracle'))).toBe(false)
  })

  it('leaves an earlier snapshot as it was', async () => {
    const { base } = await site()
    const { dir, dump, code } = await record({ site: base })
    expect(code).toBe(0)
    const before = readFileSync(join(dump, 'manifest.json'), 'utf8')
    expect((await record({ site: base, politeness: { maxRequests: 7 } }, dir)).code).toBe(4)
    expect(readFileSync(join(dump, 'manifest.json'), 'utf8')).toBe(before)
    expect(existsSync(join(dump, 'resources/en/node--page.json.gz'))).toBe(true)
  })
})

describe('a redirect to another host', () => {
  const away = (location = 'https://cdn.example.org/a.png'): Answer => ({ status: 302, headers: { location }, body: '' })

  it('stops the run at an index, and names what to set', async () => {
    const { base, seen } = await site({ '/jsonapi': away('https://www.example.org/jsonapi?hush') })
    const { code, err } = await record({ site: base })
    expect(code).toBe(2)
    expect(err).toEqual(['/jsonapi answered 302, a redirect to https://www.example.org, which is not the address in `site`. It was not followed. If that is the site, set `site` to it.'])
    expect(new Set(lines(seen))).toEqual(new Set(['GET /jsonapi']))
    expect((await record({ site: base, access: { level: 'administrator', token: 'given' } })).err).toEqual(err)
  })

  it('leaves out a type and a file, and is a route\'s own answer', async () => {
    const { base } = await site({ '/jsonapi/node/page': away(), '/sites/default/files/a.png': away(), '/old': away() })
    const requests = join(mkdtempSync(join(tmpdir(), 'polite-')), 'requests.txt')
    writeFileSync(requests, '/old\n')
    const { code, out, dir, dump } = await record({ site: base, routes: ['/old'], requests, ...realNames })
    expect(code).toBe(0)
    expect(out).toContain('  node--page: 302, left out')
    expect(out).toEqual(expect.arrayContaining(['0 public files kept', '  1 left out: 302, a redirect to another host', '  1 left out: 404']))
    expect(out.join()).not.toMatch(/[ab]\.png/)
    const answer = { status: 302, headers: { location: 'https://cdn.example.org/a.png' } }
    expect((read(dump, 'recorded/routes.json.gz') as Record<string, Recorded>)['GET /old']).toMatchObject(answer)
    expect(read(join(dir, 'oracle'), 'reads.json.gz')).toMatchObject([{ request: '/old', ...answer }])
  })
})

describe('a path the config skips', () => {
  it('is left out wherever the recording would ask for it, and is listed at the end', async () => {
    const { base, seen } = await site()
    const requests = join(mkdtempSync(join(tmpdir(), 'polite-')), 'requests.txt')
    writeFileSync(requests, '/user/1\n/jsonapi/node/page\n')
    const { code, out, dir, dump } = await record({ site: base, languages: { en: '', es: 'es' }, routes: ['/es/user/1'], requests, politeness: { skipPaths: ['/user/', '/jsonapi/file', '/sites/default/files/a.png'] } })
    expect(code).toBe(0)
    expect(lines(seen).filter((line) => /\/user\/1|jsonapi\/file/.test(line))).toEqual([])
    expect(out).toContain('  file--file: skipped by the config, left out')
    expect(out).toContain('Not sent, as what they ask for is left out:')
    expect(out).toContain('      1  GET     /es/user/{id}')
    expect(out).toContain('      1  GET     /user/{id}')
    expect(Object.keys(read(dump, 'recorded/routes.json.gz') as object).filter((key) => key.includes('user/1'))).toEqual([])
    expect((read(join(dir, 'oracle'), 'reads.json.gz') as Array<{ request: string }>).map(({ request }) => request)).toEqual(['/jsonapi/node/page'])
  })

  it('can be a file, and cannot be the index', async () => {
    const { base, seen } = await site()
    const { out } = await record({ site: base, politeness: { skipPaths: ['/sites/default/files/a.png'] } })
    expect(out).toContain('  1 left out: skipped by the config')
    seen.length = 0
    expect(await record({ site: base, politeness: { skipPaths: ['/jsonapi'] } })).toMatchObject({ code: 1, err: ['/jsonapi is below a path of `politeness.skipPaths`, and nothing can be recorded without it.'] })
    expect(seen).toEqual([])
  })
})

describe('politeness no request can be made with', () => {
  const baseUrl = 'http://site.test'
  it.each([
    [{ politeness: { userAgent: '' } }, '`politeness.userAgent` is empty, or holds a character no header may have.'],
    [{ politeness: { userAgent: 'a\nb: c' } }, '`politeness.userAgent` is empty, or holds a character no header may have.'],
    [{ politeness: { skipPaths: ['/user/', '/'] } }, '`politeness.skipPaths[1]` must be a path on the site without a query, such as /user/.'],
    [{ politeness: { skipPaths: ['user/'] } }, '`politeness.skipPaths[0]` must be a path on the site without a query, such as /user/.'],
    [{ politeness: { skipPaths: ['/oauth/'] }, access: { level: 'administrator', tokenUrl: `${baseUrl}/oauth/token`, clientId: 'c', clientSecret: 's' } }, '`access.tokenUrl` is below a path of `politeness.skipPaths`, so no token could be asked for. Take the path out, or give a token as `access.token`.'],
    [{ languages: undefined, defaultLanguage: undefined, politeness: { skipPaths: ['/oauth'] }, access: { level: 'administrator', tokenUrl: `${baseUrl}/es/oauth/token`, clientId: 'c', clientSecret: 's' } }, '`access.tokenUrl` is below a path of `politeness.skipPaths` if `es` is the prefix of a language, and the token is asked for before the languages of the site are known. Name them as `languages`, take the path out, or give a token as `access.token`.'],
  ])('exits 1 before anything is sent: %#', async (values, message) => {
    expect(await record({ site: baseUrl, ...values })).toMatchObject({ code: 1, err: [message] })
  })

  it('takes the first part of the token URL for a prefix only where it can be one', () => {
    const given = { baseUrl, politeness: { skipPaths: ['/token'] } }
    const auth = (path: string) => ({ tokenUrl: `${baseUrl}${path}`, clientId: 'c', clientSecret: 's' })
    expect(() => { checkValues({ ...given, auth: auth('/oauth/token'), allowHttpCredentials: true }) }).not.toThrow()
    expect(() => { checkValues({ ...given, auth: auth('/pt-br/token'), allowHttpCredentials: true }) }).toThrow('if `pt-br` is the prefix')
    // The config says that it is none.
    expect(() => { checkValues({ ...given, auth: auth('/es/token'), languages: { en: '' }, allowHttpCredentials: true }) }).not.toThrow()
  })
})

describe('a type the config skips', () => {
  const skipTypes = ['user--user']
  const included = [ann, file('a')]
  const shared = { ...page('a'), relationships: { uid: by } }
  const more: Record<string, Answer> = {
    '/jsonapi/shop': { body: { data: shared, included } },
    '/jsonapi/views/who/block': { body: { data: [ann, page('b')], meta: { count: 9 } } },
    '/jsonapi/me': { body: { data: ann } },
    '/router/translate-path?path=%2Fann': { body: { entity: { uuid: 'ann' }, label: 'ann', jsonapi: { resourceName: 'user--user' } } },
    '/text': { headers: { 'content-type': 'text/plain' }, body: 'text' },
  }
  const routes = ['/jsonapi/shop', '/jsonapi/views/who/block', '/jsonapi/me', '/router/translate-path?path=%2Fann', '/text',
    '/jsonapi/user/user/ann', '/jsonapi/user/user?sort=name', '/es/jsonapi/user/user', '/jsonapi/node/page/a/uid', '/jsonapi/node/page/gone/uid', '/es/jsonapi/node/page/a/uid',
    '/jsonapi/node/page/a/relationships/uid', '/jsonapi/node/page/a/tags', '/jsonapi/node/page/a/parent']
  const languages = { en: '', es: 'es' }

  it('is asked for by no route that leads to it, and is in no file, while what points at it stays', async () => {
    const { base, seen } = await site(more)
    const { code, dir, dump } = await record({ site: base, languages, skipTypes, routes, ...realNames })
    expect(code).toBe(0)
    expect(lines(seen).filter((line) => /\/jsonapi\/user\/|\/[^/]+\/uid$/.test(line) && !line.includes('relationships'))).toEqual([])
    expect(lines(seen)).toEqual(expect.arrayContaining(['GET /jsonapi/node/page/a/tags', 'GET /jsonapi/node/page/a/parent']))
    const recorded = read(dump, 'recorded/routes.json.gz') as Record<string, Recorded>
    expect(Object.keys(recorded).filter((key) => routes.includes(key.slice(4)))).toEqual(['GET /jsonapi/shop', 'GET /jsonapi/views/who/block', 'GET /text', 'GET /jsonapi/node/page/a/relationships/uid', 'GET /jsonapi/node/page/a/tags', 'GET /jsonapi/node/page/a/parent'])
    expect(recorded['GET /jsonapi/shop']!.body).toEqual({ data: shared, included: [file('a')] })
    expect(recorded['GET /jsonapi/views/who/block']!.body).toEqual({ data: [page('b')], meta: { count: 8 } })
    expect(recorded['GET /jsonapi/node/page/a/relationships/uid']!.body).toMatchObject({ data: by.data })
    expect(existsSync(join(dump, 'resources/en/user--user.json.gz'))).toBe(false)
    expect(read(dump, 'resources/en/node--page.json.gz')).toEqual([page('a'), page('b')])
    expect(existsSync(join(dir, 'oracle'))).toBe(false)
  })

  it('is asked for by no other form of such a path that Drupal takes for the same', async () => {
    const { base, seen } = await site(more)
    const forms = ['/index.php/jsonapi/user/user', '/%6asonapi/user/user', '/JSONAPI//user/user/ann', '/index.php/es/jsonapi/user/user', '/jsonapi/node/page/A/%75id']
    const { code, dump } = await record({ baseUrl: base, languages, skipTypes, routes: [...forms, '/index.php/jsonapi/node/page'] })
    expect(code).toBe(0)
    expect(lines(seen).filter((line) => forms.includes(line.slice(4)))).toEqual([])
    expect(Object.keys(read(dump, 'recorded/routes.json.gz') as object)).toContain('GET /index.php/jsonapi/node/page')
  })

  it('leaves an answer that is a list as it is', async () => {
    const lists: Record<string, Answer> = { '/list': { body: ['a', 'b'] }, '/none': { body: [] } }
    const { base } = await site(lists)
    const { dump } = await record({ baseUrl: base, skipTypes, routes: Object.keys(lists) })
    const recorded = read(dump, 'recorded/routes.json.gz') as Record<string, Recorded>
    expect([recorded['GET /list']!.body, recorded['GET /none']!.body]).toEqual([['a', 'b'], []])
  })

  it('is in no answer of Canvas Headless, as what it is about or as a component', async () => {
    const shown = (entityType: string, slots = {}) => ({ element: 'js-entity', props: { entityType, bundle: entityType === 'user' ? 'user' : 'page', uuid: 'x' }, slots })
    const content = (inner: unknown[], single = {}) => ({ element: 'js-page', slots: { default: [{ element: 'drupal-markup', slots: { default: 'text', ...single } }, ...inner] } })
    const canvas = (entityType: string, body: unknown): Answer => ({ body: { route: { entity: { entityType, bundle: entityType, id: '1' } }, content: body } })
    const { base } = await site({
      '/canvas/content-api?requestUri=/': { body: {} },
      '/canvas/content-api?requestUri=%2Fann': canvas('user', content([])),
      '/canvas/content-api/entity?type=user&id=3': { body: { managedByCanvas: false, entity: { entityType: 'user', bundle: 'user', id: '3' } } },
      '/canvas/content-api?requestUri=%2Fa': canvas('node', content([shown('user'), shown('node', { default: [shown('user')] })], { by: shown('user') })),
      '/canvas/content-api?requestUri=%2Fold': { body: { redirect: { url: '/a', statusCode: 301 } } },
    })
    const paths = ['?requestUri=%2Fann', '/entity?type=user&id=3', '?requestUri=%2Fa', '?requestUri=%2Fold'].map((path) => `/canvas/content-api${path}`)
    const { code, dump } = await record({ site: base, skipTypes, routes: paths })
    expect(code).toBe(0)
    const recorded = read(dump, 'recorded/routes.json.gz') as Record<string, Recorded>
    expect(Object.keys(recorded).filter((key) => /ann|user/.test(key))).toEqual([])
    expect(recorded['GET /canvas/content-api?requestUri=%2Fa']!.body).toMatchObject({ content: content([shown('node', { default: [] })]) })
    expect(JSON.stringify(recorded['GET /canvas/content-api?requestUri=%2Fa'])).not.toContain('"user"')
    expect(recorded['GET /canvas/content-api?requestUri=%2Fold']!.body).toEqual({ redirect: { url: '/a', statusCode: 301 } })
  })

  it('leaves out the requests that were answered with it, which are then no answer of the site', async () => {
    const { base } = await site(more)
    const requests = join(mkdtempSync(join(tmpdir(), 'polite-')), 'requests.txt')
    writeFileSync(requests, '/jsonapi/shop\n/jsonapi/me\n/jsonapi/user/user/1\n/jsonapi/file/file/a\n')
    const { dir, out } = await record({ site: base, skipTypes, requests })
    expect(read(join(dir, 'oracle'), 'reads.json.gz')).toMatchObject([{ request: '/jsonapi/file/file/a' }])
    expect(out).toContain('  2: its answer had something that is left out, or counted or filtered by it')
    expect(out).toContain('  1: it asks for a type that is left out or a path the config skips, so it was not sent')
  })

  it('is left out by `author` as a collection alone, as the presets are recorded', async () => {
    const { base, seen } = await site(more)
    const out = join(mkdtempSync(join(tmpdir(), 'polite-')), 'dump')
    await crawl({ baseUrl: base, out, preset: 't', languages, defaultLanguage: 'en', drupal: { core: '11', profile: 'x', modules: {} }, skipTypes, routes, log: () => undefined })
    expect(lines(seen)).not.toContain('GET /jsonapi/user/user?page%5Blimit%5D=50')
    expect((read(out, 'recorded/routes.json.gz') as Record<string, Recorded>)['GET /jsonapi/shop']!.body).toEqual({ data: shared, included })
  })
})

describe('collections that always answer 500', () => {
  const broken = ['staged_a--staged_a', 'staged_b--staged_b', 'staged_c--staged_c']
  const strict = { stopOn503: true, stopAfterErrors: 3, stopAfterSlow: 5, askOnce: true }
  /** A site with three such collections next to each other in its index, for the readers it fails. */
  const failing = (fails: (request: Seen) => Answer | undefined) => serve((request) => {
    const failure = fails(request)
    if (failure) return failure
    if (request.url === '/jsonapi') return { headers: { 'cache-control': 'max-age=60, public' }, body: { links: Object.fromEntries(['node--page', ...broken, 'file--file'].map((type) => [type, { href: `/jsonapi/${type.replace('--', '/')}` }])) } }
    if (request.url === '/session/token') return { headers: { 'cache-control': 'no-cache, private', 'content-type': 'text/plain' }, body: 'csrf' }
    return small(request)
  })
  const error: Answer = { status: 500, body: { errors: [{ status: '500' }] } }
  const isBroken = ({ url }: Seen): boolean => url.startsWith('/jsonapi/staged_')

  it('are left out and named by type, and the rest of the site is recorded', async () => {
    const { base, seen } = await failing((request) => (isBroken(request) ? error : undefined))
    const { code, out, err, dump } = await record({ site: base, politeness: strict })
    expect(err).toEqual([])
    expect(code).toBe(0)
    expect(lines(seen).filter((line) => line.includes('staged_'))).toEqual(['?page%5Blimit%5D=50', ''].flatMap((query) => broken.map((type) => `GET /jsonapi/${type.replace('--', '/')}${query}`)))
    const at = out.indexOf('Collections the site failed to answer. They are left out, or taken as closed to visitors if the administrator read them:')
    expect(out.slice(at + 1, at + 4)).toEqual(broken.map((type) => `  ${type}: 500 in en`))
    expect(existsSync(join(dump, 'resources/en/node--page.json.gz')) && existsSync(join(dump, 'resources/en/file--file.json.gz'))).toBe(true)
    expect(broken.filter((type) => existsSync(join(dump, `resources/en/${type}.json.gz`)))).toEqual([])
  })

  it('are recorded as they answer, once they have failed again', async () => {
    const answered: Answer = { status: 500, headers: { 'cache-control': 'must-revalidate, no-store' }, body: { errors: [{ status: '500', detail: 'Cannot query staged entities.', links: { via: { href: '/jsonapi/staged_a/staged_a' } } }] } }
    const { base, seen } = await failing((request) => (request.url.includes('/staged_') ? answered : request.url === '/es/jsonapi' ? { headers: { 'cache-control': 'max-age=60, public' }, body: { links: { 'staged_a--staged_a': { href: '/es/jsonapi/staged_a/staged_a' } } } } : undefined))
    const { code, out, dump } = await record({ site: base, politeness: { ...strict, askOnce: false }, languages: { en: '', es: 'es' }, skipTypes: ['staged_b--staged_b'] })
    expect(code).toBe(0)
    const recorded = read(dump, 'recorded/routes.json.gz') as Record<string, Recorded>
    expect(Object.keys(recorded).filter((key) => key.includes('staged_'))).toEqual(['GET /jsonapi/staged_a/staged_a', 'GET /jsonapi/staged_c/staged_c', 'GET /es/jsonapi/staged_a/staged_a'])
    expect(recorded['GET /es/jsonapi/staged_a/staged_a']).toEqual({ status: 500, headers: { 'content-type': 'application/vnd.api+json', 'cache-control': 'must-revalidate, no-store' }, body: answered.body })
    expect(lines(seen).filter((line) => line.endsWith('/jsonapi/staged_a/staged_a'))).toHaveLength(2)
    expect(out).toContain('  staged_a--staged_a: 500 is recorded as the answer of its collection')
    const { body, status } = createDrupal(loadDump(dump), { baseUrl: 'https://drupal.test' }).handle('GET', '/jsonapi/staged_a/staged_a')
    expect({ body, status }).toEqual({ status: 500, body: answered.body })
  })

  it.each<[string, Answer]>([['answer', { body: { data: [] } }], ['answer 503', { status: 503, body: '' }], ['hang', { hangs: 'before' }]])('are not recorded where they %s when they are asked again', async (_, again) => {
    const { base } = await failing((request) => (isBroken(request) ? (request.url.includes('?') ? error : again) : undefined))
    const { code, out, dump } = await record({ site: base, politeness: { ...strict, stopOn503: false, timeoutMs: 200 }, skipTypes: broken.slice(1) })
    expect(code).toBe(0)
    expect(out).toContain('  staged_a--staged_a: its failure did not last, so it is not recorded')
    expect(Object.keys(read(dump, 'recorded/routes.json.gz') as object).join()).not.toContain('staged_')
  })

  it('are sanitized like any other route', async () => {
    const user = { type: 'user--user', id: 'ann', attributes: { name: 'Ann Planted', mail: 'ann.planted@site.test' } }
    const { base } = await failing((request) => (isBroken(request) ? { status: 500, body: { errors: [{ detail: 'Failed for ann.planted@site.test' }] } } : request.url.startsWith('/jsonapi/user') ? { body: { data: user } } : undefined))
    const { code, dump } = await record({ site: base, politeness: strict, skipTypes: broken.slice(1), routes: ['/jsonapi/user/user/ann'], sanitize: { users: { keep: 'all' } } })
    expect(code).toBe(0)
    const recorded = JSON.stringify(read(dump, 'recorded/routes.json.gz'))
    expect(recorded).toContain('GET /jsonapi/staged_a/staged_a')
    expect(recorded).not.toContain('planted')
  })

  it('are named once for a visitor who is failed where the administrator is not', async () => {
    const { base } = await failing((request) => (isBroken(request) ? (request.headers.authorization ? { body: { data: [{ type: 'staged_a--staged_a', id: 's', attributes: {} }] } } : error) : undefined))
    const { code, out, dump } = await record({ site: base, politeness: strict, access: { level: 'administrator', token: 'given' } })
    expect(code).toBe(0)
    expect(out).toContain('  staged_a--staged_a: 500 in en')
    expect((read(dump, 'access/en.json.gz') as Record<string, unknown>)['staged_a--staged_a']).toMatchObject({ forbidden: true })
    // The mock would give a recorded failure to an administrator too.
    expect(read(dump, 'recorded/routes.json.gz')).not.toHaveProperty('GET /jsonapi/staged_a/staged_a')
  })

  it('are told from a site in trouble, which fails what it had answered too', async () => {
    let troubled = false
    const { base, seen } = await failing((request) => {
      troubled ||= isBroken(request)
      return troubled ? error : undefined
    })
    const { code, out, err, dump } = await record({ site: base, politeness: strict })
    expect(code).toBe(2)
    expect(err).toEqual([expect.stringMatching(/^Stopped by `politeness.stopAfterErrors`: 3 requests in a row failed, the last with 500\. A request that had answered before then failed too, with 500\. The last request was GET \/session\/token/)])
    expect(lines(seen).slice(-4)).toEqual([...broken.map((type) => `GET /jsonapi/${type.replace('--', '/')}?page%5Blimit%5D=50`), 'GET /session/token'])
    expect(out).toContain('  staged_a--staged_a: 500 in en')
    expect(existsSync(dump)).toBe(false)
  })

  it('stop the run at the first 503 among them', async () => {
    const { base, seen } = await failing((request) => (isBroken(request) ? { status: 503, body: '' } : undefined))
    expect(await record({ site: base, politeness: strict })).toMatchObject({ code: 2, err: [expect.stringMatching(/^Stopped by `politeness.stopOn503`/)] })
    expect(seen.filter(isBroken)).toHaveLength(1)
  })

  it('stop the build of a preset, as before', async () => {
    const { base } = await failing((request) => (isBroken(request) ? error : undefined))
    const out = join(mkdtempSync(join(tmpdir(), 'polite-')), 'dump')
    await expect(crawl({ baseUrl: base, out, preset: 't', languages: { en: '' }, defaultLanguage: 'en', drupal: { core: '11', profile: 'x', modules: {} }, log: () => undefined })).rejects.toThrow('the snapshot would hold part of /jsonapi/staged_a/staged_a')
  })
})

describe('collections whose first page never comes', () => {
  const strict = { stopOn503: true, stopAfterErrors: 3, stopAfterSlow: 0, askOnce: true, timeoutMs: 80 }
  const types = ['slow_a--slow_a', 'slow_b--slow_b', 'slow_c--slow_c']
  const isSlow = ({ url }: Seen): boolean => url.startsWith('/jsonapi/slow_')
  const pageOf = (type: string): string => `GET /jsonapi/${type.replace('--', '/')}?page%5Blimit%5D=50`
  /** A site with such collections next to each other in its index. */
  const hanging = (slow: (request: Seen) => Answer | undefined, count = 3) => serve((request) => {
    const answer = slow(request)
    if (answer) return answer
    if (request.url === '/jsonapi') return { headers: { 'cache-control': 'max-age=60, public' }, body: { links: Object.fromEntries(['node--page', ...types.slice(0, count), 'file--file'].map((type) => [type, { href: `/jsonapi/${type.replace('--', '/')}` }])) } }
    if (request.url === '/session/token') return { headers: { 'cache-control': 'no-cache, private', 'content-type': 'text/plain' }, body: 'csrf' }
    return small(request)
  })
  const heading = 'Collections the site failed to answer. They are left out, or taken as closed to visitors if the administrator read them:'

  it.each(['before', 'half way'] as const)('are asked for once, left out and named by type where they hang %s', async (hangs) => {
    const { base, seen } = await hanging((request) => (isSlow(request) ? { hangs, headers: { 'content-type': 'application/json' } } : undefined))
    const { code, out, err, dump } = await record({ site: base, politeness: { ...strict, askOnce: false } })
    expect(err).toEqual([])
    expect(code).toBe(0)
    expect(lines(seen).filter((line) => line.includes('slow_'))).toEqual(types.map(pageOf))
    // The third in a row has the site checked, as a third 5xx does.
    expect(lines(seen)[lines(seen).indexOf(pageOf(types[2]!)) + 1]).toBe('GET /session/token')
    expect(out).toContain('  slow_a--slow_a: no answer in time, left out')
    const at = out.indexOf(heading)
    expect(out.slice(at + 1, at + 4)).toEqual(types.map((type) => `  ${type}: no answer in time in en`))
    expect(existsSync(join(dump, 'resources/en/node--page.json.gz')) && existsSync(join(dump, 'resources/en/file--file.json.gz'))).toBe(true)
    expect(types.filter((type) => existsSync(join(dump, `resources/en/${type}.json.gz`)))).toEqual([])
  })

  it('are taken as closed to a visitor where the administrator has an answer', async () => {
    const { base } = await hanging((request) => (!isSlow(request) ? undefined : request.headers.authorization ? { body: { data: [{ type: types[0], id: 's', attributes: {} }] } } : request.url.endsWith('?page%5Blimit%5D=50') ? { hangs: 'before' } : { status: 403, body: {} }), 1)
    const { code, out, err, dump } = await record({ site: base, politeness: strict, sanitize: { types: { 'slow_a--*': 'keep' } }, access: { level: 'administrator', token: 'given' } })
    expect(err).toEqual([expect.stringContaining('drafts are kept too')])
    expect(code).toBe(0)
    expect(out).toContain('  slow_a--slow_a: no answer in time in en')
    expect((read(dump, 'access/en.json.gz') as Record<string, unknown>)['slow_a--slow_a']).toMatchObject({ forbidden: true })
  })

  it('can be the accounts, which are then closed to a visitor', async () => {
    const { base } = await hanging((request) => (request.url === '/jsonapi' ? { body: { links: { 'node--page': { href: '/jsonapi/node/page' }, 'user--user': { href: '/jsonapi/user/user' } } } } : request.url === '/jsonapi/user/user?page%5Blimit%5D=50' && !request.headers.authorization ? { hangs: 'before' } : undefined))
    const { code, out, err, dump } = await record({ site: base, politeness: strict, access: { level: 'administrator', token: 'given' } })
    expect(err).toEqual([])
    expect(code).toBe(0)
    expect(out).toContain('  user--user: no answer in time in en')
    expect((read(dump, 'access/en.json.gz') as Record<string, unknown>)['user--user']).toMatchObject({ forbidden: true })
  })

  it('are told from a site in trouble, which no longer answers what it had', async () => {
    let troubled = false
    const { base, seen } = await hanging((request) => {
      troubled ||= isSlow(request)
      return troubled ? { hangs: 'before' } : undefined
    })
    const { code, err, dump } = await record({ site: base, politeness: strict })
    expect(code).toBe(2)
    expect(err).toEqual([expect.stringMatching(/^Stopped by `politeness.stopAfterErrors`: 3 requests in a row failed, the last with no answer\. A request that had answered before then failed too, with no answer/)])
    expect(lines(seen).slice(-4)).toEqual([...types.map(pageOf), 'GET /session/token'])
    expect(existsSync(dump)).toBe(false)
  })

  it('stop the run when it is a later page that never comes, as part of the type is read', async () => {
    const { base } = await hanging((request) => (request.url.includes('offset') && request.url.includes('slow_') ? { hangs: 'before' } : isSlow(request) ? { body: { data: [{ type: types[0], id: 's' }], links: { next: { href: '/jsonapi/slow_a/slow_a?page%5Boffset%5D=1' } } } } : undefined), 1)
    expect(await record({ site: base, politeness: strict })).toMatchObject({ code: 2, err: [expect.stringMatching(/^GET \/jsonapi\/slow_a\/slow_a: no whole answer after 80 ms/)] })
  })

  it('stop the run when it is a new token that never comes, as that is no fault of the type', async () => {
    let asked = 0
    const { base } = await hanging((request) => (request.url === '/oauth/token' ? (asked++ ? { hangs: 'before' } : { body: { access_token: 'first', expires_in: 300 } }) : isSlow(request) ? { status: 401, body: {} } : undefined), 1)
    const access = { level: 'administrator', tokenUrl: `${base}/oauth/token`, clientId: 'c', clientSecret: 's' }
    expect(await record({ site: base, politeness: strict, sanitize: { types: { 'slow_a--*': 'keep' } }, access })).toMatchObject({ code: 2, err: [expect.stringContaining('drafts are kept too'), expect.stringMatching(/^POST \/oauth\/token: no whole answer after 80 ms/)] })
    expect(asked).toBe(2)
  })

  it('stop the run when no answer came for another reason', async () => {
    const { base } = await hanging(() => undefined, 1)
    const real = globalThis.fetch
    vi.spyOn(globalThis, 'fetch').mockImplementation((url, init) => (String(url).includes('slow_') ? Promise.reject(new TypeError('fetch failed')) : real(url, init)))
    expect(await record({ site: base, politeness: strict })).toMatchObject({ code: 2, err: ['GET /jsonapi/slow_a/slow_a: fetch failed'] })
  })

  it('stop the build of a preset, as before', async () => {
    const { base } = await hanging((request) => (isSlow(request) ? { hangs: 'before' } : undefined), 1)
    const out = join(mkdtempSync(join(tmpdir(), 'polite-')), 'dump')
    await expect(crawl({ baseUrl: base, out, preset: 't', languages: { en: '' }, defaultLanguage: 'en', drupal: { core: '11', profile: 'x', modules: {} }, politeness: { timeoutMs: 80 }, log: () => undefined })).rejects.toThrow(/slow_a: no whole answer after 80 ms/)
  })
})

describe('a collection whose pages repeat a resource', () => {
  it('stops a run that asks once, as it cannot be read again', async () => {
    const { base, seen } = await site({ '/jsonapi/node/page': { body: { data: [page('a')], links: { next: { href: '/jsonapi/node/page?page%5Boffset%5D=1' } } } }, '/jsonapi/node/page?page%5Boffset%5D=1': { body: { data: [page('a')] } } })
    const { code, err } = await record({ site: base, politeness: { askOnce: true } })
    expect(code).toBe(2)
    expect(err).toEqual([expect.stringMatching(/its pages repeat 1 of 2 resources.*`politeness.askOnce` rules out/)])
    expect(new Set(lines(seen)).size).toBe(seen.length)
  })
})

describe('a config that says where the requests go and names none', () => {
  const warned = async (config: Record<string, unknown>) => {
    const { base } = await serve(small)
    const dir = mkdtempSync(join(tmpdir(), 'polite-'))
    writeFileSync(join(dir, 'requests.txt'), '/jsonapi/node/page')
    const { code, err } = await record({ site: base, ...config, ...(config.requests ? { requests: join(dir, 'requests.txt') } : {}) }, dir)
    expect(code).toBe(0)
    return { err, written: existsSync(join(dir, 'oracle')) }
  }

  it('is recorded with a warning on standard error', async () => {
    const oracleOut = join(mkdtempSync(join(tmpdir(), 'nowhere-')), 'oracle')
    expect(await warned({ oracleOut })).toEqual({ err: ['The config has `oracleOut` and no `requests`, so no request is recorded and nothing is written there. Name the file of requests in `requests`, or take `oracleOut` out.'], written: false })
    expect(existsSync(oracleOut)).toBe(false)
  })

  it('is not warned of when it has both or neither', async () => {
    expect(await warned({})).toEqual({ err: [], written: false })
    expect(await warned({ requests: true })).toEqual({ err: [], written: true })
  })
})
