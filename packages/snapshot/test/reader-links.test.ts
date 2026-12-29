/** The links of a site where Drupal gives an administrator more of them than a visitor, as JSON:API Hypermedia lets a module do. */

import { createHash } from 'node:crypto'
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import type { Document, Manifest, Resource } from 'decoupled-drupal-mock'
import { createDrupal } from 'decoupled-drupal-mock'
import { loadDump } from 'decoupled-drupal-mock/node'
import { afterEach, describe, expect, it } from 'vitest'
import { crawl } from '../src/crawl'
import { withVisitorLinks } from '../src/record/reader-links'
import { recordSiteOf, serveSite, withDrafts } from './sanitize-site'
import type { Row, Site } from './sanitize-site'
import { closeServers, lines } from './serve'

afterEach(closeServers)

type Links = Record<string, { href: string, meta?: Record<string, unknown> }>

const PAGE = 'node--page'
const at = (path: string): { href: string } => ({ href: `/jsonapi/node/page/${path}` })
const own = (id: string): Links => ({ 'self': at(`${id}?resourceVersion=id%3A7`), 'working-copy': at(`${id}?resourceVersion=rel%3Aworking-copy`) })
const field = (id: string): Links => ({ related: at(`${id}/field_near?resourceVersion=id%3A7`), self: at(`${id}/relationships/field_near?resourceVersion=id%3A7`) })
const page = (id: string, links: Links, relationship: Links, attributes: Record<string, unknown> = {}): Resource =>
  ({ type: PAGE, id, links, attributes: { drupal_internal__nid: 1, status: true, ...attributes }, relationships: { field_near: { data: null, links: relationship } } }) as unknown as Resource

const forAdmin = (id: string): Links => ({ ...own(id), 'edit-form': { href: `/node/${id}/edit` }, 'delete-form': { href: `/node/${id}/delete` }, 'share': { href: '/share?by=administrator' } })
const forVisitor = (id: string): Links => ({ ...own(id), share: { href: '/share?by=visitor' } })
const reorder = { reorder: { href: '/admin/reorder' } }
/** A page that both readers get, each with links of their own. */
const both = (id: string): Row => ({ resource: page(id, forAdmin(id), { ...field(id), ...reorder }), visitor: page(id, forVisitor(id), field(id)) })
/** A page that only the administrator gets. */
const draft = (id: string): Row => ({ resource: page(id, forAdmin(id), { ...field(id), ...reorder }, { status: false }), visitor: 'none' })

const listing = (admin: boolean) => ({ body: {
  data: [admin ? both('a').resource : both('a').visitor],
  included: [admin ? both('b').resource : both('b').visitor],
  links: { self: { href: '/jsonapi/listing' }, ...(admin ? { 'add-form': { href: '/node/add' } } : {}) },
} })
const site: Site = {
  types: { [PAGE]: [both('a'), both('b'), draft('c')], 'user--user': [] },
  more: {
    '/jsonapi/listing': listing,
    '/jsonapi': (admin) => ({ headers: { 'cache-control': 'max-age=60, public' }, body: { links: { [PAGE]: { href: '/jsonapi/node/page' }, 'user--user': { href: '/jsonapi/user/user' } }, ...(admin ? { meta: { links: { me: { href: '/jsonapi/user/user/me' } } } } : {}) } }),
  },
}
/** The same, where both readers get what the visitor does. */
const alike: Site = { types: { [PAGE]: [{ resource: both('a').visitor as Resource }, { resource: both('b').visitor as Resource }], 'user--user': [] }, more: { '/jsonapi/listing': listing(false) } }

/** Core alone, with a draft, and with configuration that a visitor may not list. Core adds the same links for every reader. */
const core: Site = {
  types: {
    [PAGE]: [{ resource: page('a', own('a'), field('a')) }, { resource: page('c', own('c'), field('c'), { status: false }), visitor: 'none' }],
    'menu--menu': [{ resource: { type: 'menu--menu', id: 'm', links: { self: { href: '/jsonapi/menu/menu/m' } }, attributes: { drupal_internal__id: 'main' } } as unknown as Resource }],
    'user--user': [],
  },
  forbids: ['menu--menu'],
}

/** A hash of each file of a dump, of its manifest without what every run changes, and of the requests it took. */
const hashOf = (dump: string, requests: string[]): string => {
  const { built: _built, files: _files, ...rest } = JSON.parse(readFileSync(join(dump, 'manifest.json'), 'utf8')) as Manifest & { snapshot?: { tool?: unknown, sanitize?: { policy?: string } } }
  delete rest.snapshot?.tool
  // The hash of the rules has tests of its own, and is another one with each change of a rule.
  delete rest.snapshot?.sanitize?.policy
  const files = (readdirSync(dump, { recursive: true }) as string[]).filter((file) => /\.(gz|json)$/.test(file) && file !== 'manifest.json').sort()
  return createHash('sha256').update(JSON.stringify([rest, files.map((file) => [file, (file.endsWith('.gz') ? gunzipSync(readFileSync(join(dump, file))) : readFileSync(join(dump, file))).toString('utf8')]), requests])).digest('hex')
}
const linksIn = (resources: Resource[] | undefined): Record<string, unknown> => Object.fromEntries((resources ?? []).map(({ id, links, relationships }) => [id, { links, field: relationships!.field_near!.links }]))
// With the drafts, as they were kept by default when the hashes were taken.
const config = withDrafts({ routes: ['/jsonapi/listing'] })

describe('what a recording had before the recorder knew of a reader\'s links', () => {
  // Each hash was taken from the recorder as it was before that.
  it('is what a visitor\'s snapshot has', async () => {
    const run = await recordSiteOf(site, config, { visitor: true })
    expect(run.code, run.out.join('\n')).toBe(0)
    expect(hashOf(join(run.folder, 'dump'), run.lines())).toBe('a67883079cb1937cdd9eea6b97c4736a662a3057d2ffea2364b3d0dbdea5bace')
  })

  it('is what an administrator\'s has where both readers get the same links', async () => {
    const run = await recordSiteOf(alike, config)
    expect(run.code, run.out.join('\n')).toBe(0)
    expect(hashOf(join(run.folder, 'dump'), run.lines())).toBe('85a6312fc93da01f356c90cf6f76169fd9fb0338c7a2d436817791afda4294b7')
    expect(run.report()!.json.administratorLinks).toEqual([])
  })

  it('is what an administrator\'s has of a site with core\'s links alone, with what a visitor cannot read', async () => {
    const run = await recordSiteOf(core, withDrafts({ sanitize: { types: { 'menu--menu': 'keep' } } }))
    expect(run.code, run.out.join('\n')).toBe(0)
    expect(run.resources(PAGE)!.map(({ id, links }) => [id, links])).toEqual([['a', own('a')], ['c', own('c')]])
    expect(run.resources('menu--menu')).toHaveLength(1)
    expect(hashOf(join(run.folder, 'dump'), run.lines())).toBe('bc86b431263a07e4e01043965387bd9635a460bd2c5b079874b7c13bfe066284')
  })

  it('is what a preset has, with the administrator\'s links', async () => {
    const { base, seen } = await serveSite(site)
    const out = join(mkdtempSync(join(tmpdir(), 'preset-')), 'dump')
    await crawl({ baseUrl: base, out, preset: 'p', languages: { en: '' }, defaultLanguage: 'en', drupal: { core: '11.5.1', profile: 'minimal', modules: {} }, auth: { token: 'given' }, routes: ['/jsonapi/listing'], log: () => undefined })
    expect(hashOf(out, lines(seen))).toBe('93177a2946cb7ba19d23a65a4ee7a9ee0e21ca280e7e3523ac36db733dcb399b')
  })
})

describe('an administrator\'s snapshot of a site that gives an administrator more links', () => {
  const ADMINISTRATORS = /edit-form|delete-form|by=administrator|reorder|add-form|"me"/

  it.each([['sanitized', {}], ['not sanitized', { unsanitized: true }]])('has the links a visitor gets, and core\'s alone where a visitor gets nothing, when it is %s', async (_, options) => {
    const run = await recordSiteOf(site, config, options)
    expect(run.code, run.out.join('\n')).toBe(0)
    const expected = { a: { links: forVisitor('a'), field: field('a') }, b: { links: forVisitor('b'), field: field('b') }, c: { links: own('c'), field: field('c') } }
    for (const langcode of ['en', 'es']) expect(linksIn(run.resources(PAGE, langcode))).toEqual(expected)
  })

  it('has none of the administrator\'s in a recorded answer, in what it includes, in a request or in the index', async () => {
    const run = await recordSiteOf(site, config, { requests: ['/jsonapi/listing', '/jsonapi'] })
    expect(run.code, run.out.join('\n')).toBe(0)
    const { data, included, links } = run.recorded()['GET /jsonapi/listing']!.body as { data: Resource[], included: Resource[], links: unknown }
    expect(linksIn([...data, ...included])).toEqual({ a: { links: forVisitor('a'), field: field('a') }, b: { links: forVisitor('b'), field: field('b') } })
    expect(links).toEqual({ self: { href: '/jsonapi/listing' } })
    expect(run.reads().map(({ request }) => request)).toEqual(['/jsonapi/listing', '/jsonapi'])
    for (const file of readdirSync(run.folder, { recursive: true }) as string[]) {
      if (!/\.(gz|json)$/.test(file) || file.startsWith('dump.report')) continue
      const bytes = readFileSync(join(run.folder, file))
      expect((file.endsWith('.gz') ? gunzipSync(bytes) : bytes).toString('utf8'), file).not.toMatch(ADMINISTRATORS)
    }
  })

  it('has the mock give a visitor the links that the site does', async () => {
    const run = await recordSiteOf(site, config)
    const { body } = createDrupal(loadDump(join(run.folder, 'dump')), { baseUrl: 'https://drupal.test' }).handle('GET', '/jsonapi/node/page')
    const given = (body as Document).data as Resource[]
    expect(given.map(({ id, links }) => [id, Object.keys(links!)])).toEqual([['a', ['self', 'working-copy', 'share']], ['b', ['self', 'working-copy', 'share']]])
    expect(given.map(({ relationships }) => Object.keys(relationships!.field_near!.links!))).toEqual([['related', 'self'], ['related', 'self']])
  })

  it('takes no request for it', async () => {
    // Taken from the recorder as it was before it knew of a reader's links.
    expect((await recordSiteOf(site, config)).lines()).toHaveLength(44)
  })

  it('keeps core\'s links alone for a type whose list a visitor is refused, and for an account that a visitor may not read', async () => {
    const run = await recordSiteOf({
      types: {
        [PAGE]: [{ resource: { ...both('a').resource, relationships: { uid: { data: { type: 'user--user', id: 'u' } } } } }],
        'menu--menu': [{ resource: { type: 'menu--menu', id: 'm', links: forAdmin('m'), attributes: { drupal_internal__id: 'main' } } as unknown as Resource }],
        'user--user': [{ resource: { type: 'user--user', id: 'u', links: forAdmin('u'), attributes: { drupal_internal__uid: 5 } } as unknown as Resource, visitor: 'none' }],
      },
      forbids: ['menu--menu'],
    }, { sanitize: { types: { 'menu--menu': 'keep' } } })
    expect(run.code, run.out.join('\n')).toBe(0)
    expect(run.resources('menu--menu')![0]!.links).toEqual(own('m'))
    expect(run.resources('user--user')![0]!.links).toEqual(own('u'))
  })

  it('names the links in the report, with how many resources of each type had them', async () => {
    const run = await recordSiteOf(site, config)
    const { json, markdown } = run.report()!
    expect(json.administratorLinks).toEqual([{ type: PAGE, resources: 3, links: ['delete-form', 'edit-form', 'reorder', 'share'] }])
    expect(markdown).toContain('\nResources that lost links a visitor does not get: 3. By type: `node--page` 3 (`delete-form`, `edit-form`, `reorder`, `share`).\n')
  })

  it('does not count what is left out', async () => {
    const run = await recordSiteOf(site, { ...config, sanitize: { unpublished: 'drop' } })
    expect(run.report()!.json.administratorLinks).toEqual([{ type: PAGE, resources: 2, links: ['delete-form', 'edit-form', 'reorder'] }])
  })
})

describe('the links of one resource', () => {
  const holding = (links: Links | undefined, field?: Links): Resource => ({ type: PAGE, id: 'a', ...(links ? { links } : {}), ...(field ? { relationships: { field_near: { data: null, links: field } } } : {}) }) as unknown as Resource
  const update = { linkParams: { rel: ['self', 'update'] } }
  const self = at('a?resourceVersion=id%3A7')

  it('are as they were, in the same order, where the visitor gets them all', () => {
    const own = holding(forVisitor('a'), field('a'))
    const { resource, lost } = withVisitorLinks(own, holding(forVisitor('a'), field('a')))
    expect(JSON.stringify(resource)).toBe(JSON.stringify(own))
    expect(lost).toEqual([])
  })

  it('leave out what a module put beside `self` for the administrator', () => {
    const own = holding({ self: { ...self, meta: update } })
    expect(withVisitorLinks(own, holding({ self })).resource.links).toEqual({ self })
    expect(withVisitorLinks(own, undefined).resource.links).toEqual({ self })
    expect(own.links!.self).toHaveProperty('meta')
  })

  it('are core\'s to other revisions too where a visitor cannot read it, without what a module put beside them', () => {
    const revisions = { 'latest-version': at('a?resourceVersion=rel%3Alatest-version'), self, 'working-copy': at('a?resourceVersion=rel%3Aworking-copy') }
    const own = holding({ ...revisions, 'edit-form': at('edit'), 'working-copy': { ...revisions['working-copy'], meta: update } })
    expect(withVisitorLinks(own, undefined)).toEqual({ resource: holding(revisions), lost: ['edit-form'] })
    // The visitor's own read says what a visitor gets, so nothing is added to that.
    expect(withVisitorLinks(own, holding({ self })).resource.links).toEqual({ self })
  })

  it.each([['/node/a/latest'], ['/jsonapi/node/page/a?resourceVersion=id%3A9'], ['/node/a/review?resourceVersion=rel%3Alatest-version']])('are not a module\'s own of the same name, such as one to %s', (href) => {
    expect(withVisitorLinks(holding({ self, 'latest-version': { href } }), undefined)).toEqual({ resource: holding({ self }), lost: ['latest-version'] })
  })

  it('name the revision that the copy holds, where the visitor read another one', () => {
    const later = 'a?resourceVersion=id%3A8'
    expect(withVisitorLinks(holding({ self }), holding({ self: { ...at(later), meta: { seen: true } } })).resource.links).toEqual({ self: { ...self, meta: { seen: true } } })
    expect(withVisitorLinks(holding({}, { self }), holding({}, { self: at(later) })).resource.relationships!.field_near!.links).toEqual({ self })
  })

  it('go by their names where Drupal put a hash after them, which differs in each answer', () => {
    const own = holding({ 'self--aB3dE6g': self, 'self--hI9kL2n': { ...self, meta: update }, 'open--oP5rS8u': at('1'), 'open--vW1yZ4b': at('2') })
    expect(withVisitorLinks(own, undefined)).toEqual({ resource: holding({ self }), lost: ['self', 'open'] })
    expect(withVisitorLinks(own, holding({ self, 'open--cD7fG0h': at('1'), 'open--jK3mN6q': at('2') }))).toEqual({ resource: holding({ self, 'open--cD7fG0h': at('1'), 'open--jK3mN6q': at('2') }), lost: ['self'] })
  })

  it('name the revision that the copy holds with a hash after them too, whichever of them it is', () => {
    const older = at('a?resourceVersion=id%3A3')
    const later = at('a?resourceVersion=id%3A8')
    const own = { 'self--aB3dE6g': older, 'self--hI9kL2n': self }
    const visitor = { 'self--cD7fG0h': { ...later, meta: { seen: true } }, 'self--jK3mN6q': older }
    const shared = { 'self--cD7fG0h': { ...self, meta: { seen: true } }, 'self--jK3mN6q': older }
    expect(withVisitorLinks(holding(own), holding(visitor))).toEqual({ resource: holding(shared), lost: [] })
    expect(withVisitorLinks(holding({}, own), holding({}, visitor)).resource.relationships!.field_near!.links).toEqual(shared)
    // The administrator got one more, so only the visitor's has no hash.
    expect(withVisitorLinks(holding({ 'self--aB3dE6g': at('a/more'), 'self--hI9kL2n': self }), holding({ self: later }))).toEqual({ resource: holding({ self }), lost: ['self'] })
    // One that leads elsewhere is a module's, and has the address that the visitor got.
    const elsewhere = { 'self--cD7fG0h': older, 'self--jK3mN6q': at('b?resourceVersion=id%3A8') }
    expect(withVisitorLinks(holding(own), holding(elsewhere)).resource.links).toEqual(elsewhere)
  })

  it('have the ones that a visitor alone gets', () => {
    expect(withVisitorLinks(holding({ self }), holding({ self, register: at('register') }))).toEqual({ resource: holding({ self, register: at('register') }), lost: [] })
  })

  it('are only those of core on a relationship that the visitor does not see', () => {
    expect(withVisitorLinks(holding({ self }, { ...field('a'), ...reorder }), holding({ self }))).toEqual({ resource: holding({ self }, field('a')), lost: ['reorder'] })
  })

  it('stay away from a resource that has none, and keep `self` where the visitor gets no link', () => {
    expect(withVisitorLinks(holding(undefined), holding(undefined)).resource).not.toHaveProperty('links')
    expect(withVisitorLinks(holding(undefined), undefined).resource).not.toHaveProperty('links')
    expect(withVisitorLinks(holding({ self }), holding(undefined)).resource.links).toEqual({ self })
  })
})
