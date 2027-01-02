import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createContext, pathsOn } from '../src/record/context'
import { apart } from '../src/record/cache'
import { recordCanvas } from '../src/record/canvas'
import { NO_SKIPS } from '../src/record/skip-types'
import { excluded, scrub } from '../src/record/exclude'
import { publicFilesOf, recordFiles } from '../src/record/files'
import { recordSite } from '../src/record/index'
import { finish } from '../src/record/manifest'
import { indexOrder, linksOf } from '../src/record/indexes'
import { collect, getSteady } from '../src/record/pages'
import { askedAs, recordRequests, withoutToken } from '../src/record/requests'
import { recordMenus, recordViews, routerPaths } from '../src/record/routes'
import { SiteBusyError } from '../src/site/errors'
import type { Resource } from 'decoupled-drupal-mock'
import type { LanguageReading, RecordContext, RecordOptions } from '../src/record/context'
import type { SiteAnswer, SiteClient } from '../src/site/client'

const resource = (type: string, id: string, attributes: Record<string, unknown> = {}): Resource => ({ type, id, attributes })
const answer = (body: unknown, status = 200, headers: Record<string, string> = {}): SiteAnswer => ({ status, headers, body })

describe('a link as a path on the site', () => {
  it('keeps the query and drops the host, whichever the site wrote', () => {
    expect(pathsOn('http://site.test')('https://other.test/jsonapi/node/page?sort=id')).toBe('/jsonapi/node/page?sort=id')
  })

  it('drops the directory of a site that is served from one', () => {
    const pathOf = pathsOn('http://site.test/drupal')
    expect(pathOf('http://site.test/drupal/jsonapi')).toBe('/jsonapi')
    expect(pathOf('/node/1')).toBe('/node/1')
  })
})

describe('the indexes', () => {
  it('are read with the prefixed languages first, each in the order it is given', () => {
    expect(indexOrder({ en: '', es: 'es', fr: 'fr' })).toEqual([['es', 'es'], ['fr', 'fr'], ['en', '']])
  })

  it('are refused by status, naming the language\'s path', () => {
    expect(() => linksOf(answer({}, 503), 'es', '/es', (href) => href)).toThrow('/es/jsonapi answered 503.')
  })
})

describe('a read that fails', () => {
  const failing = (failures: number): { client: SiteClient, asked: () => number } => {
    let asked = 0
    return { client: { get: () => Promise.resolve(answer({}, asked++ < failures ? 502 : 200)) } as unknown as SiteClient, asked: () => asked }
  }

  it('is tried again until the site answers', async () => {
    const { client, asked } = failing(1)
    expect((await getSteady(client, '/', {}, [])).status).toBe(200)
    expect(asked()).toBe(2)
  })

  it('is given up after the third', async () => {
    const { client, asked } = failing(9)
    expect((await getSteady(client, '/', {}, [])).status).toBe(502)
    expect(asked()).toBe(3)
  })
})

describe('an excluded resource', () => {
  const exclusion = { exclude: ({ id }: Resource) => id === 'build', ids: new Set(['user--user:build']) }

  it('is known by the options, or by its id once the crawl has left it out', () => {
    expect(excluded(resource('user--user', 'build'), { exclude: undefined, ids: exclusion.ids })).toBe(true)
    expect(excluded(resource('user--user', 'build'), { ...exclusion, ids: new Set() })).toBe(true)
    expect(excluded(resource('user--user', 'editor'), exclusion)).toBe(false)
  })

  it('leaves a list, its count and what it includes', () => {
    const users = [resource('user--user', 'build'), resource('user--user', 'editor')]
    expect(scrub(answer({ data: users, included: users, meta: { count: 7 } }), exclusion).body).toEqual({ data: [users[1]], included: [users[1]], meta: { count: 6 } })
  })

  it('changes nothing of a body that is no JSON:API document', () => {
    const linkset = answer({ linkset: [] })
    expect(scrub(linkset, exclusion)).toBe(linkset)
  })
})

describe('a route\'s own cache headers', () => {
  const cache = { public: { 'cache-control': 'max-age=60, public' }, private: { 'cache-control': 'must-revalidate, no-cache, private' } }

  it('are kept only where they are not the pair\'s', () => {
    expect(apart(answer({}, 200, { 'content-type': 'text/html', 'cache-control': 'max-age=60, public' }), cache).headers).toEqual({ 'content-type': 'text/html' })
    expect(apart(answer({}, 200, { 'cache-control': 'max-age=5, public' }), cache).headers).toEqual({ 'cache-control': 'max-age=5, public' })
  })

  it('are dropped for a site that has no pair', () => {
    expect(apart(answer({}, 200, { 'content-type': 'text/html', 'cache-control': 'max-age=5' }), undefined).headers).toEqual({ 'content-type': 'text/html' })
  })
})

describe('a collection whose pages link in a circle', () => {
  /** Reads a collection of two pages, of which the second links to itself for so many reads. It gives up after 40. */
  const read = async (times: number, asksOnce: boolean) => {
    const asked: string[] = []
    const lines: string[] = []
    const get = async (path: string): Promise<SiteAnswer> => {
      if (asked.push(path) > 40) throw new Error('read without end')
      const second = path.includes('offset')
      const loops = second && asked.filter((one) => one === path).length <= times
      return answer({ data: [resource('node--page', second ? 'b' : 'a')], links: !second || loops ? { next: { href: '/jsonapi/node/page?page%5Boffset%5D=1' } } : {} })
    }
    const context = { client: { get, asksOnce } as unknown as SiteClient, log: (line: string) => lines.push(line), pathOf: (href: string) => href, broken: undefined, options: { baseUrl: 'http://site.test' } }
    const found = await collect(context, 'en', '/jsonapi/node/page', {}, new Set()).catch((err: unknown) => (err as Error).message)
    return { found, lines, asked }
  }

  it('is read again from its first page, and is whole once the site has settled', async () => {
    const { found, lines, asked } = await read(1, false)
    expect(found).toEqual([resource('node--page', 'a'), resource('node--page', 'b')])
    expect(lines).toEqual(['  /jsonapi/node/page: a page links back to one that was read, so it is read again'])
    expect(asked).toHaveLength(4)
  })

  it('stops the recording when it stays so, and at once where each URL is asked for once', async () => {
    const stays = await read(99, false)
    expect(stays.found).toMatch(/a page links back to one that was read.*Record again once the site has settled/)
    expect(stays.asked).toHaveLength(6)
    const once = await read(99, true)
    expect(once.found).toMatch(/a page links back to one that was read.*`politeness.askOnce` rules out/)
    expect(once.asked).toHaveLength(2)
  })
})

describe('the paths the router is asked for', () => {
  const resources = {
    'node--page': [resource('node--page', 'a', { drupal_internal__nid: 1, path: { alias: '/about' } })],
    'view--view': [
      resource('view--view', 'v', { status: true, display: {
        default: { display_plugin: 'default' },
        page: { display_plugin: 'page', display_options: { path: 'recipes' } },
        argument: { display_plugin: 'page', display_options: { path: 'recipes/%node' } },
        admin: { display_plugin: 'page', display_options: { path: 'admin/recipes' } },
      } }),
      resource('view--view', 'w', { status: false, display: { page: { display_plugin: 'page', display_options: { path: 'off' } } } }),
    ],
  }

  it('leave out a view that is disabled, and a page for administrators or with an argument', () => {
    expect(routerPaths(resources, '', true).paths).toEqual(['/', '/node', '/about', '/node/1', '/recipes'])
  })

  it('are asked with a prefix, and without one too in the default language alone', () => {
    const prefixed = ['/en', '/en/node', '/en/about', '/en/node/1', '/en/recipes']
    expect(routerPaths(resources, '/en', true)).toEqual({ prefixed, paths: [...prefixed, '/', '/node', '/about', '/node/1', '/recipes'] })
    expect(routerPaths(resources, '/en', false).paths).toEqual(prefixed)
  })

  it('leave out each resource that JSON:API omits for every user, and log it', () => {
    const bare = (type: string): Resource => ({ type, id: 'bare' })
    const types = ['node--page', 'taxonomy_term--tags', 'canvas_page--canvas_page', 'view--view']
    const lines: string[] = []
    const omitted = Object.fromEntries(types.map((type) => [type, [bare(type)]]))
    expect(routerPaths(omitted, '', true, (line) => lines.push(line)).paths).toEqual(['/', '/node'])
    expect(lines).toEqual([
      '  node--page: bare has no drupal_internal__nid, so the router is not asked for its system path',
      '  taxonomy_term--tags: bare has no drupal_internal__tid, so the router is not asked for its system path',
      '  canvas_page--canvas_page: bare has no drupal_internal__id, so the router is not asked for its system path',
    ])
  })
})

describe('a menu and a view with no attributes', () => {
  it('are passed over and logged, and the others are recorded', async () => {
    const asked: string[] = []
    const lines: string[] = []
    const context = { client: { get: async (path: string) => { asked.push(path); return answer({}) } }, recorded: {}, asked: new Set(), cache: undefined, exclusion: { ids: new Set() }, skips: NO_SKIPS, log: (line: string) => lines.push(line) } as unknown as RecordContext
    const reading = { lang: '', resources: {
      'menu--menu': [{ type: 'menu--menu', id: 'm' }, resource('menu--menu', 'n', { drupal_internal__id: 'main' })],
      'view--view': [{ type: 'view--view', id: 'v' }, resource('view--view', 'w', { drupal_internal__id: 'recipes', display: { default: {} } }), resource('view--view', 'x', { drupal_internal__id: 'bare' })],
    } } as unknown as LanguageReading
    await recordMenus(context, reading)
    await recordViews(context, reading)
    expect(asked).toEqual(['/jsonapi/menu_items/main', '/system/menu/main/linkset', '/jsonapi/views/recipes/default'])
    expect(lines).toEqual([
      '  menu--menu: m has no drupal_internal__id, so its links are not recorded',
      '  view--view: v has no drupal_internal__id, so its displays are not recorded',
    ])
  })
})

describe('the public files', () => {
  it('are the ones below Drupal\'s public directory, once each', () => {
    const file = (url?: string): Resource => resource('file--file', 'f', { uri: { url } })
    expect([...publicFilesOf([file('/sites/default/files/a.png'), file('/system/files/b.png'), file('/sites/default/files/a.png'), file()])]).toEqual(['/sites/default/files/a.png'])
  })
})

describe('a public file that fails', () => {
  const languages = { en: { resources: { 'file--file': ['a', 'b'].map((id) => resource('file--file', id, { uri: { url: `/sites/default/files/${id}.png` } })) } } } as unknown as RecordContext['languages']
  const recording = (failure: Error) => {
    const lines: string[] = []
    const client = { request: () => Promise.reject(failure) } as unknown as SiteClient
    return { lines, done: recordFiles({ client, languages, log: (line) => lines.push(line), snapshot: undefined as never }) }
  }

  it('is left out and logged, and stops the build when the client says so', async () => {
    const broken = recording(new Error('no route'))
    await broken.done
    expect(broken.lines).toEqual(['  file /sites/default/files/a.png: no route, left out', '  file /sites/default/files/b.png: no route, left out', '0 public files kept'])
    const busy = recording(new SiteBusyError('busy'))
    await expect(busy.done).rejects.toThrow('busy')
    expect(busy.lines).toEqual([])
  })

  it('is not counted among the ones that are kept', async () => {
    const lines: string[] = []
    const kept: string[] = []
    const client = { request: (url: string) => Promise.resolve(new Response('image', { status: url.endsWith('a.png') ? 200 : 404 })) } as unknown as SiteClient
    await recordFiles({ client, languages, log: (line) => lines.push(line), snapshot: { writeBytes: (file: string) => kept.push(file) } as never })
    expect(kept).toEqual(['files/a.png'])
    expect(lines).toEqual(['  file /sites/default/files/b.png: 404, left out', '1 public files kept'])
  })

  it('stops the build when it breaks off half way', async () => {
    const client = { request: () => Promise.resolve({ ok: true, arrayBuffer: () => Promise.reject(new TypeError('terminated')) }) } as unknown as SiteClient
    await expect(recordFiles({ client, languages, log: () => undefined, snapshot: undefined as never })).rejects.toThrow('GET /sites/default/files/a.png stopped half way: terminated')
  })
})

describe('Canvas Headless', () => {
  it('is asked for the entities that have an id, and not for one omitted for every user', async () => {
    const asked: string[] = []
    const lines: string[] = []
    const client = { get: (path: string) => { asked.push(path); return Promise.resolve(answer({})) } } as unknown as SiteClient
    const context = { client, log: (line: string) => lines.push(line), recorded: {}, asked: new Set(), exclusion: { exclude: undefined, ids: new Set() }, skips: NO_SKIPS } as unknown as RecordContext
    await recordCanvas(context, { present: true }, ['/'], {
      'canvas_page--canvas_page': [resource('canvas_page--canvas_page', 'c', { drupal_internal__id: 3 }), { type: 'canvas_page--canvas_page', id: 'd' }],
      'node--page': [{ type: 'node--page', id: 'a' }, resource('node--page', 'b', { drupal_internal__nid: 2 })],
    })
    expect(asked).toEqual(['/canvas/content-api?requestUri=%2F', '/canvas/content-api/entity?type=canvas_page&id=3', '/canvas/content-api/entity?type=node&id=2'])
    expect(lines).toEqual([
      'Canvas Headless: 1 paths',
      '  canvas_page--canvas_page: d is omitted for every user and has no data, so Canvas Headless is not asked for it',
      '  node--page: a is omitted for every user and has no data, so Canvas Headless is not asked for it',
    ])
  })
})

describe('an oracle line', () => {
  it('names an account only before its path', () => {
    expect(askedAs('@editor /jsonapi/node/page')).toEqual(['editor', '/jsonapi/node/page'])
    expect(askedAs('/jsonapi?q=@editor')).toEqual([undefined, '/jsonapi?q=@editor'])
  })

  it('loses a session\'s token from a link, and keeps any other value of that name', () => {
    const link = `/user/logout?token=${'a'.repeat(43)}`
    expect(withoutToken({ link, other: '/x?token=short' })).toEqual({ link: '/user/logout?token=token', other: '/x?token=short' })
  })
})

describe('a recording with no hooks', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  /** A site with one page and Canvas Headless, and the method of each request it gets. */
  const start = async (options: Partial<RecordOptions> = {}): Promise<{ context: RecordContext, methods: Set<string> }> => {
    const methods = new Set<string>()
    const bodies: Record<string, unknown> = {
      '/jsonapi': { links: { 'node--page': { href: 'http://site.test/jsonapi/node/page' } } },
      '/jsonapi/node/page': { data: [resource('node--page', 'a', { drupal_internal__nid: 1 })] },
      '/canvas/content-api': {},
    }
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
      methods.add(init?.method ?? 'GET')
      const body = bodies[new URL(url).pathname]
      return Promise.resolve(new Response(JSON.stringify(body ?? {}), { status: body ? 200 : 404, headers: { 'content-type': 'application/json' } }))
    })
    const out = join(mkdtempSync(join(tmpdir(), 'record-')), 'dump')
    return { methods, context: await createContext({ baseUrl: 'http://site.test', out, preset: 't', languages: { en: '' }, defaultLanguage: 'en', drupal: { core: '11', profile: 'x', modules: {} }, log: () => undefined, ...options }, { mode: 'read-only' }) }
  }

  it('records the site, Canvas and the oracle among it, and sends nothing but GETs', async () => {
    const { context, methods } = await start({ oracle: ['/jsonapi/node/page'] })
    await recordSite(context)
    const { files, oracle } = finish(context)
    expect([...methods]).toEqual(['GET'])
    expect(Object.keys(files)).toEqual(['index/en.json', 'resources/en/node--page.json.gz', 'filters.json.gz', 'recorded/routes.json.gz'])
    expect(Object.keys(context.recorded)).toContain('GET /canvas/content-api/entity?id=1&type=node')
    expect(Object.keys(context.recorded).filter((key) => key.includes('#'))).toEqual([])
    expect(Object.keys(oracle!)).toEqual(['reads.json.gz'])
  })

  it('stops at an oracle line that names an account, rather than ask as a visitor', async () => {
    const { context } = await start({ oracle: ['@editor /jsonapi'] })
    await expect(recordRequests(context)).rejects.toThrow('The requests file asks as editor, and this recording signs no account in.')
  })

  it('stops at a line that reads from the answer of a step, as there is none', async () => {
    const { context } = await start({ oracle: ['/node/{1.data.id}'] })
    await expect(recordRequests(context)).rejects.toThrow('The request /node/{1.data.id} cannot be asked: {1.data.id} is not in the answer of step 1.')
  })
})
