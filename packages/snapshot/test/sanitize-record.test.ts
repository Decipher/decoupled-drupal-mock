/** The `record` command and what it replaces, against a small Drupal whose personal values are all planted. */

import { afterEach, describe, expect, it } from 'vitest'
import { SANITIZED } from '../src/args'
import { closeServers } from './serve'
import { recordSiteOf, resource, row, withDrafts } from './sanitize-site'
import type { Row, Site } from './sanitize-site'

afterEach(closeServers)

const bySam = { uid: { data: { type: 'user--user', id: 'sam', meta: { drupal_internal__target_id: 7 } } } }
const sam: Row = {
  resource: resource('user--user', 'sam', { drupal_internal__uid: 7, name: 'Sam Planted', display_name: 'Sam Planted', mail: 'sam@planted.test', preferred_langcode: 'en', field_phone: 'planted 1' }),
  visitor: resource('user--user', 'sam', { display_name: 'Sam Planted' }),
}
const storage = row('field_storage_config--field_storage_config', 'line', { entity_type: 'node', field_name: 'field_line', field_storage_config_type: 'telephone' })

describe('a sanitized recording', () => {
  const page = row('node--page', 'a', { drupal_internal__nid: 1, title: 'A page', revision_log: 'planted log', field_line: 'planted 2', field_contact_email: 'desk@planted.test' }, bySam)
  const site: Site = {
    types: { 'node--page': [page], 'user--user': [sam], 'field_storage_config--field_storage_config': [storage] },
    more: {
      '/jsonapi/me': { body: { data: sam.visitor } },
      '/jsonapi/node/page/a?include=uid': { body: { data: page.resource, included: [sam.visitor] } },
      // A module's own document, with a resource some way down.
      '/shop': { body: { carts: [{ lines: [{ item: resource('order_item--default', 'line', { field_gift_email: 'gift@planted.test' }) }] }] } },
      '/text': { headers: { 'content-type': 'text/plain' }, body: 'text' },
    },
  }
  const config = { routes: ['/jsonapi/me', '/shop', '/text'] }
  const requests = ['/jsonapi/node/page/a?include=uid']

  it('gives a resource the same values in its type, in a route and in a request', async () => {
    const { code, out, resources, recorded, reads } = await recordSiteOf(site, config, { requests })
    expect(code, out.join('\n')).toBe(0)
    const [user] = resources('user--user')!
    expect(user!.attributes).toEqual({ drupal_internal__uid: 7, name: 'user-7', display_name: 'user-7', mail: 'user-7@example.com', preferred_langcode: 'en', field_phone: 'redacted' })
    expect(resources('user--user', 'es')).toEqual([user])
    const [kept] = resources('node--page')!
    expect(kept).toEqual({ ...page.resource, attributes: { ...page.resource.attributes, revision_log: null, field_line: '555-0100', field_contact_email: 'node--page.1.field_contact_email@example.com' } })
    const shown = { ...sam.visitor as object, attributes: { display_name: 'user-7' } }
    expect(recorded()['GET /jsonapi/me']!.body).toEqual({ data: shown })
    expect(reads()[0]!.body).toEqual({ data: kept, included: [shown] })
    expect(recorded()['GET /shop']!.body).toMatchObject({ carts: [{ lines: [{ item: { attributes: { field_gift_email: 'order_item--default.line.field_gift_email@example.com' } } }] }] })
    expect(recorded()['GET /text']!.body).toBe('text')
  })

  it.each([[false], [true]])('writes and prints no planted value, as a visitor too: %s', async (visitor) => {
    const { everything } = await recordSiteOf(site, config, { requests, visitor })
    expect(everything()).not.toMatch(/planted/i)
  })

  it('says how many values it replaced, by type and field', async () => {
    const { out } = await recordSiteOf(site, config, { requests })
    expect(out).toContain('Values replaced: 14 in resources, and 6 where recorded answers repeat them')
    expect(out).toContain('  user--user.display_name: 2 and 2')
    expect(out[0]).toBe(SANITIZED)
  })

  it('knows a field by its name alone where no field storage was read, and says so', async () => {
    const { out, resources } = await recordSiteOf({ types: { 'node--page': [page] } }, {}, { visitor: true })
    expect(out).toContain('No field storage was read, so fields are known by their names alone and not by their types.')
    expect(resources('node--page')![0]!.attributes).toMatchObject({ field_line: 'planted 2', revision_log: null })
  })

  it('takes the rules of the config', async () => {
    const { resources } = await recordSiteOf(site, { sanitize: { fields: { 'node--page.title': 'redact', 'node--page.revision_log': 'keep' } } })
    expect(resources('node--page')![0]!.attributes).toMatchObject({ title: 'redacted', revision_log: 'planted log' })
  })
})

describe('configuration', () => {
  const display = { default: { display_options: { api_token: 'planted token', recipients: ['desk@planted.test'], theme: 'Sam', bypass: 'yes' } } }
  const site: Site = {
    types: { 'view--view': [row('view--view', 'v', { drupal_internal__id: 'v', display, dependencies: {} })], 'user--user': [sam], 'node--page': [row('node--page', 'a', { note: { api_token: 'kept' } }, bySam)] },
    config: ['view--view'],
    more: { '/jsonapi/unread': { body: { data: resource('acme--acme', 'x', { dependencies: {}, key_secret: 'planted secret' }) } } },
  }

  it('loses its secrets and addresses, and keeps a word that is somebody\'s name', async () => {
    const { resources, recorded, out, everything } = await recordSiteOf(site, { routes: ['/jsonapi/unread'] })
    expect(resources('view--view')![0]!.attributes!.display).toEqual({ default: { display_options: { api_token: '<redacted>', recipients: ['redacted@example.com'], theme: 'Sam', bypass: 'yes' } } })
    // What a type that was not read is, its own fields tell.
    expect(recorded()['GET /jsonapi/unread']!.body).toMatchObject({ data: { attributes: { key_secret: '<redacted>' } } })
    expect(resources('node--page')![0]!.attributes).toEqual({ note: { api_token: 'kept' } })
    expect(out).toContain('  view--view.display.default.display_options.api_token: 2 and 0')
    expect(everything()).not.toMatch(/planted/)
  })
})

describe('rules that cannot be used', () => {
  it.each([
    [{ sanitize: true }, '  `sanitize` must be an object, not true or false.'],
    [{ sanitize: { fields: { 'node--page.title': 'mask' } } }, '  `sanitize.fields.node--page.title` must be "fake" or "redact" or "null" or "keep".'],
    [{ sanitize: { fields: { title: 'keep' } } }, '`sanitize.fields.title` must name a type and a field, as `<type>.<field>` or `<type>.<field>.<property>`.'],
  ])('stop the command before it asks for anything: %#', async (config, message) => {
    const { code, out, seen } = await recordSiteOf({ types: {} }, config)
    expect(code).toBe(1)
    expect(out).toContain(message)
    expect(seen).toEqual([])
  })
})

describe('why Drupal refuses a visitor each resource', () => {
  const ALIAS = 'path_alias--path_alias'
  const PAGE = 'node--page'
  const hidden = (type: string, id: string, attributes: Record<string, unknown> = {}): Row => ({ ...row(type, id, attributes), visitor: 'none' })
  const aliases = [1, 2, 3].map((at) => hidden(ALIAS, `a${at}`, { alias: `/alias-${at}`, path: `/node/${at}` }))
  /** The resources that a visitor asked for by their ids. */
  const asked = ({ lines }: Awaited<ReturnType<typeof recordSiteOf>>, type: string): string[] => lines().filter((line) => new RegExp(`/jsonapi/${type.replace('--', '/')}/[a-z]`).test(line)).map((line) => line.split('/').at(-1)!)
  const ONE = { languages: { en: '' } }

  it('is not asked for a type that is dropped as a visitor reads none of it', async () => {
    const run = await recordSiteOf({ types: { [ALIAS]: aliases, [PAGE]: [row(PAGE, 'p1', { status: true })] } }, ONE)
    expect(run.code, run.out.join('\n')).toBe(0)
    expect(run.resources(ALIAS)).toBeUndefined()
    expect(asked(run, ALIAS)).toEqual([])
    expect(run.out).toContain('  path_alias--path_alias: a visitor reads none of it, and 3 were read. A rule in `sanitize.types` can keep it')
    expect(run.access()).not.toHaveProperty([ALIAS])
  })

  it('is asked where a rule keeps the type, and where nothing is sanitized', async () => {
    const site: Site = { types: { [ALIAS]: aliases } }
    for (const run of [await recordSiteOf(site, { ...ONE, sanitize: { types: { [ALIAS]: 'keep' } } }), await recordSiteOf(site, ONE, { unsanitized: true })]) {
      expect(asked(run, ALIAS)).toEqual(['a1', 'a2', 'a3'])
      expect(run.access()[ALIAS]).toEqual({ visible: [], refusals: { 'The current user is not allowed to GET the selected resource. It is hidden.': [] } })
    }
  })

  it('is asked once every type is read where a type of drafts alone stays', async () => {
    const drafts = [1, 2].map((at) => hidden(PAGE, `p${at}`, { status: false, drupal_internal__nid: at }))
    const run = await recordSiteOf({ types: { [PAGE]: drafts, 'view--view': [] } }, withDrafts(ONE))
    expect(run.resources(PAGE)).toHaveLength(2)
    expect(asked(run, PAGE).slice(0, 2)).toEqual(['p1', 'p2'])
    expect(run.lines().findIndex((line) => line.endsWith('/jsonapi/node/page/p1'))).toBeGreaterThan(run.lines().findLastIndex((line) => line.includes('/jsonapi/view/view')))
    expect(Object.keys(run.access()[PAGE]!)).toEqual(['visible', 'refusals', 'unpublished'])
  })

  it('leaves nothing in the access of a type that stays where Drupal gives the usual reason', async () => {
    const drafts = [hidden(PAGE, 'p1', { status: false })]
    const bare = { status: 403, body: { errors: [{ detail: 'The current user is not allowed to GET the selected resource.' }] } }
    const run = await recordSiteOf({ types: { [PAGE]: drafts }, more: { '/jsonapi/node/page/p1': bare } }, withDrafts(ONE))
    expect(run.access()[PAGE]).not.toHaveProperty('refusals')
  })
})
