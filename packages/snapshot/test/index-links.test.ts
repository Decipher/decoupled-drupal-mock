/** The links of an index that lead to no resource type, as JSON:API Hypermedia lets a module add. */

import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { linksOf } from '../src/record/indexes'
import { recordSiteOf, resource, row } from './sanitize-site'
import type { Site } from './sanitize-site'
import { closeServers } from './serve'

afterEach(closeServers)

/** As JSON:API Hypermedia writes a link whose relation is not its key. */
const related = (...rel: string[]) => ({ meta: { linkParams: { rel } } })
const split = (links: Record<string, unknown>, lang = '') => {
  const { types, others } = linksOf({ status: 200, headers: {}, body: { links } }, 'es', lang, (href) => href)
  return { types: Object.keys(types), others }
}

describe('a link of the index', () => {
  it.each<[string, string, unknown]>([
    ['of a bundle', 'node--page', { href: '/jsonapi/node/page' }],
    // Commerce API and JSON:API Extras give a type a name of their own.
    ['of a type with another name', 'currency', { href: '/jsonapi/currencies' }],
    ['without an address', 'node--page', null],
    ['with parameters that say nothing of its relation', 'node--page', { href: '/jsonapi/node/page', meta: { linkParams: { title: 'Pages' } } }],
    ['with its own name for a relation', 'node--page', { href: '/jsonapi/node/page', ...related('node--page', 'item') }],
  ])('is of a type: one %s', (_, name, link) => { expect(split({ [name]: link })).toEqual({ types: [name], others: [] }) })

  it.each<[string, string, unknown]>([
    // As the menu items module names them.
    ['whose relation is not its name', 'menu_items--main', { href: '/jsonapi/menu_items/main', ...related('menu_items') }],
    ['outside JSON:API', 'log-out', { href: '/user/logout' }],
    ['to the index', 'start', { href: '/jsonapi' }],
    ['to a path that only starts like it', 'other--api', { href: '/jsonapi-other/a' }],
  ])('is of no type: one %s', (_, name, link) => { expect(split({ [name]: link })).toEqual({ types: [], others: [name] }) })

  it('is neither when it is the one of the index itself', () => { expect(split({ self: { href: '/jsonapi' } })).toEqual({ types: [], others: [] }) })

  it('stops the reading when a type is linked in another language, and not for any other link', () => {
    expect(() => split({ 'node--page': { href: '/en/jsonapi/node/page' } }, '/es')).toThrow('/es/jsonapi links node--page to /en/jsonapi/node/page, outside es.')
    expect(split({ 'log-out': { href: '/user/logout' }, 'node--page': { href: '/es/jsonapi/node/page' } }, '/es')).toEqual({ types: ['node--page'], others: ['log-out'] })
  })
})

describe('the indexes of the presets', () => {
  const presets = fileURLToPath(new URL('../../../presets', import.meta.url))
  it.each(readdirSync(presets))('link types alone, whatever the types are called: %s', (preset) => {
    for (const file of readdirSync(`${presets}/${preset}/dump/index`)) {
      const { links } = JSON.parse(readFileSync(`${presets}/${preset}/dump/index/${file}`, 'utf8')) as { links: Record<string, unknown> }
      const { types, others } = linksOf({ status: 200, headers: {}, body: { links } }, 'en', '', (href) => new URL(href).pathname)
      expect(others).toEqual([])
      expect(['self', ...Object.keys(types)].sort()).toEqual(Object.keys(links).sort())
    }
  })
})

describe('a site whose index has links of modules', () => {
  const page = row('node--page', 'a', { title: 'One' })
  const site: Site = {
    types: { 'node--page': [page] },
    links: { 'menu_items--main': { href: '/jsonapi/menu_items/main', ...related('menu_items') }, 'log-out': { href: '/user/logout' } },
  }

  it('is planned without them, and the plan names them', async () => {
    const { out } = await recordSiteOf(site, {}, { flags: ['--plan'] })
    expect(out).toEqual(expect.arrayContaining(['Types: 1', '  log-out: not a type, not read', '  menu_items--main: not a type, not read']))
    expect(out.join('\n')).toContain('The collections of 1 types')
    expect((await recordSiteOf({ types: site.types }, {}, { flags: ['--plan'] })).out.join()).not.toContain('not a type')
  })

  it('is recorded without them, and the log names them for each language', async () => {
    const { code, out, lines, report, manifest } = await recordSiteOf(site)
    expect(code, out.join('\n')).toBe(0)
    expect(out.filter((line) => line === '  menu_items--main: not a type, not read')).toHaveLength(2)
    expect(lines().filter((line) => /logout|menu_items\/main\?/.test(line))).toEqual([])
    expect(report()!.json.types.map(({ type }) => type)).toEqual(['node--page'])
    expect(manifest()).toMatchObject({ snapshot: { sanitize: { types: { 'node--page': 'permitted' } } } })
  })

  const shop = resource('store--online', 's', { name: 'Shop' })
  it.each([
    ['one resource', { data: shop }],
    ['no resource', { data: null }],
    ['resources of other types', { data: [shop] }],
  ])('has a route and no type for a link that nothing marks and that answers %s', async (_, body) => {
    const paths = ['', '/es'].flatMap((lang) => ['', '?page%5Blimit%5D=50'].map((query) => `${lang}/jsonapi/current-store${query}`))
    const { code, out, recorded, resources, report, lines } = await recordSiteOf({ ...site, links: { 'current-store': { href: '/jsonapi/current-store' } }, more: Object.fromEntries(paths.map((path) => [path, { body }])) }, { sanitize: { types: { 'store--online': 'keep' } } })
    expect(code, out.join('\n')).toBe(0)
    expect(out).toContain('  current-store: not a type, as it does not list resources of its name. It is recorded as a route')
    expect(recorded()['GET /jsonapi/current-store']!.body).toMatchObject(body)
    expect(resources('current-store')).toBeUndefined()
    expect(lines().filter((line) => /current-store\?(?:filter|sort)/.test(line))).toEqual([])
    expect(report()!.json.types.map(({ type }) => type)).not.toContain('current-store')
  })
})
