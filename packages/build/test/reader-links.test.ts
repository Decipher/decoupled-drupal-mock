/** The links of a site where Drupal gives an administrator more of them than a visitor, as JSON:API Hypermedia lets a module do. */

import { createHash } from 'node:crypto'
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import type { Manifest, Resource } from 'decoupled-drupal-mock'
import { afterEach, describe, expect, it } from 'vitest'
import { crawl } from '../src/crawl'
import { recordSiteOf, serveSite } from './sanitize-site'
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

/** A hash of each file of a dump, of its manifest without what every run changes, and of the requests it took. */
const hashOf = (dump: string, requests: string[]): string => {
  const { built: _built, files: _files, ...rest } = JSON.parse(readFileSync(join(dump, 'manifest.json'), 'utf8')) as Manifest & { snapshot?: { tool?: unknown, sanitize?: { policy?: string } } }
  delete rest.snapshot?.tool
  // The hash of the rules has tests of its own, and is another one with each change of a rule.
  delete rest.snapshot?.sanitize?.policy
  const files = (readdirSync(dump, { recursive: true }) as string[]).filter((file) => /\.(gz|json)$/.test(file) && file !== 'manifest.json').sort()
  return createHash('sha256').update(JSON.stringify([rest, files.map((file) => [file, (file.endsWith('.gz') ? gunzipSync(readFileSync(join(dump, file))) : readFileSync(join(dump, file))).toString('utf8')]), requests])).digest('hex')
}
const config = { routes: ['/jsonapi/listing'] }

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
  })

  it('is what a preset has, with the administrator\'s links', async () => {
    const { base, seen } = await serveSite(site)
    const out = join(mkdtempSync(join(tmpdir(), 'preset-')), 'dump')
    await crawl({ baseUrl: base, out, preset: 'p', languages: { en: '' }, defaultLanguage: 'en', drupal: { core: '11.5.1', profile: 'minimal', modules: {} }, auth: { token: 'given' }, routes: config.routes, log: () => undefined })
    expect(hashOf(out, lines(seen))).toBe('93177a2946cb7ba19d23a65a4ee7a9ee0e21ca280e7e3523ac36db733dcb399b')
  })
})
