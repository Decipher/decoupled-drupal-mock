/** The `record` command and what it replaces, against a small Drupal whose personal values are all planted. */

import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { main } from '../src/cli'
import { eachResource, mapResources } from '../src/sanitize/document'
import { closeServers } from './serve'
import { recordSiteOf, resource, row } from './sanitize-site'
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
    expect(out[0]).toBe('Personal values are replaced in the fields the rules know. Free text is not searched for them yet.')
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

  it('can be left out by a test, and by no config', async () => {
    const { out, resources, everything } = await recordSiteOf(site, config, { requests, unsanitized: true })
    expect(out[0]).toBe('Nothing is sanitized: the snapshot is a full copy of what the reader could read.')
    expect(resources('user--user')).toEqual([sam.resource])
    expect(everything()).toContain('gift@planted.test')
    expect(await recordSiteOf(site, { unsanitized: true })).toMatchObject({ code: 1 })
  })
})

describe('rules that cannot be used', () => {
  it.each([
    [{ sanitize: false }, '  `sanitize` must be an object, not true or false.'],
    [{ sanitize: { fields: { 'node--page.title': 'mask' } } }, '  `sanitize.fields.node--page.title` must be "fake" or "redact" or "null" or "keep".'],
    [{ sanitize: { fields: { title: 'keep' } } }, '`sanitize.fields.title` must name a type and a field, as `<type>.<field>` or `<type>.<field>.<property>`.'],
  ])('stop the command before it asks for anything: %#', async (config, message) => {
    const { code, out, seen } = await recordSiteOf({ types: {} }, config)
    expect(code).toBe(1)
    expect(out).toContain(message)
    expect(seen).toEqual([])
  })

  it('are refused by `author`, which would ignore them', async () => {
    const err: string[] = []
    const never = (): never => { throw new Error('called') }
    const file = join(mkdtempSync(join(tmpdir(), 'author-')), 'build.json')
    writeFileSync(file, JSON.stringify({ sanitize: {} }))
    expect(await main(['author', file], {}, { stdout: () => undefined, stderr: (line) => err.push(line), drush: never, crawl: never })).toBe(1)
    expect(err).toEqual(['The config has `sanitize`, and `author` keeps everything it reads. The `record` command sanitizes.'])
  })
})

describe('the resources of a body', () => {
  const deep = { list: [null, 'text', { type: 'a--a', id: '1', attributes: { nested: { type: 'b--b', id: '2', links: {} } } }, { type: 'c--c', id: '3' }, { type: 'd--d', attributes: {} }] }

  it('are found at any depth, and an identifier is not one', () => {
    const found: string[] = []
    eachResource(deep, ({ type }) => { found.push(type) })
    expect(found).toEqual(['a--a', 'b--b'])
  })

  it('are changed in a copy', () => {
    const before = structuredClone(deep)
    const after = mapResources(deep, (item) => ({ ...item, meta: { seen: true } })) as typeof deep
    expect(after.list[2]).toEqual({ type: 'a--a', id: '1', attributes: { nested: { type: 'b--b', id: '2', links: {}, meta: { seen: true } } }, meta: { seen: true } })
    expect(deep).toEqual(before)
  })
})
