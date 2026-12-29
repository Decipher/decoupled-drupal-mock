/** What a sanitized recording leaves out, against a small Drupal of which a visitor reads some. */

import { afterEach, describe, expect, it } from 'vitest'
import { closeServers } from './serve'
import { recordSiteOf, resource, row, withDrafts } from './sanitize-site'
import type { Row, Site } from './sanitize-site'

afterEach(closeServers)

const to = (type: string, id: string) => ({ data: { type, id } })
const none = (given: Row): Row => ({ ...given, visitor: 'none' })
const file = (id: string) => row('file--file', id, { status: true, uri: { url: `/sites/default/files/${id}.png` } })

const page = resource('node--page', 'a', { drupal_internal__nid: 1, status: true }, {
  draft: to('node--page', 'draft'), hidden: to('node--page', 'hidden'), ledger: { data: [{ type: 'acme_ledger--entry', id: '1' }, { type: 'acme_ledger--entry', id: 'missing' }] },
  owner: to('consumer--consumer', 'app'), root: to('taxonomy_term--tags', 'virtual'), unread: to('node--page', 'unread'), picture: to('file--file', 'private'),
})
const ledger = [none(row('acme_ledger--entry', '1', { status: true })), none(row('acme_ledger--entry', '2', { status: false }))]
const site: Site = {
  types: {
    'node--page': [{ resource: page }, none(row('node--page', 'hidden', { drupal_internal__nid: 2, status: true, path: { alias: '/hidden' } })), none(row('node--page', 'draft', { drupal_internal__nid: 3, status: false }))],
    // Every one of this type is a draft.
    'node--news': [none(row('node--news', 'n', { drupal_internal__nid: 4, status: false }))],
    'acme_ledger--entry': ledger,
    'acme_rule--acme_rule': [none(row('acme_rule--acme_rule', 'r', { status: false }))],
    'image_style--image_style': [none(row('image_style--image_style', 'wide', { status: true }))],
    'file--file': [file('public'), none(file('private'))],
    'easy_email--default': [none(row('easy_email--default', 'mail'))],
    'consumer--consumer': [none(row('consumer--consumer', 'app', { label: 'app' }))],
  },
  config: ['acme_rule--acme_rule', 'image_style--image_style'],
  more: {
    '/sites/default/files/public.png': { body: 'image' },
    '/sites/default/files/private.png': { body: 'image' },
    '/jsonapi/list': { body: { data: [resource('node--page', 'hidden'), page], included: [resource('consumer--consumer', 'app')], meta: { count: 5 } } },
    '/jsonapi/ledgers': { body: { data: resource('acme_ledger--entry', '1') } },
    '/jsonapi/alone': { body: { data: resource('node--page', 'hidden') } },
    '/router/translate-path?path=%2Fold': { body: { entity: { uuid: 'hidden' }, label: 'Hidden', jsonapi: { resourceName: 'node--page' } } },
    '/jsonapi/renamed': { body: { data: [resource('purchase', '1', { order_number: '1', order_items: [] })] } },
    '/jsonapi/node/page/a/owner': { body: { data: resource('consumer--consumer', 'app') } },
  },
}
const routes = ['/jsonapi/list', '/jsonapi/ledgers', '/jsonapi/alone', '/router/translate-path?path=%2Fold', '/jsonapi/renamed', '/jsonapi/node/page/a/owner']
const ids = (list: Array<{ id: string }> | undefined) => list?.map(({ id }) => id)

describe('a sanitized administrator recording', () => {
  it('leaves out a type a visitor reads nothing of, and keeps one of drafts alone and one the table names', async () => {
    const { code, out, resources, access, filters } = await recordSiteOf(site, withDrafts())
    expect(code, out.join('\n')).toBe(0)
    expect(resources('acme_ledger--entry')).toBeUndefined()
    // Its `status` says that it is turned off, which is no draft.
    expect(resources('acme_rule--acme_rule')).toBeUndefined()
    expect(ids(resources('node--news'))).toEqual(['n'])
    expect(ids(resources('image_style--image_style'))).toEqual(['wide'])
    expect(Object.keys(access())).not.toContain('acme_ledger--entry')
    expect(Object.keys(filters())).toEqual(expect.arrayContaining(['node--page', 'node--news']))
    expect(Object.keys(filters())).not.toContain('acme_ledger--entry')
    expect(out).toEqual(expect.arrayContaining([
      'Types left out: 4',
      '  acme_ledger--entry: a visitor reads none of it, and 2 were read. A rule in `sanitize.types` can keep it',
      '  easy_email--default: the built-in rule easy_email--*',
      '  consumer--consumer: never read',
      'Resources left out of the types that stay, as a visitor does not read them or as they are private files: 2',
      '  node--page: 1',
      '  file--file: 1',
    ]))
  })

  it('leaves out a resource that is published and hidden, keeps a draft, and empties what named the first', async () => {
    const { resources, access } = await recordSiteOf(site, withDrafts())
    expect(ids(resources('node--page'))).toEqual(['a', 'draft'])
    const { relationships } = resources('node--page')![0]!
    expect(relationships).toEqual({
      ...page.relationships, hidden: { data: null }, picture: { data: null }, owner: { data: null },
      // One that was deleted is told by its id, and is left as it was.
      ledger: { data: [{ type: 'acme_ledger--entry', id: 'missing' }] },
    })
    expect(access()['node--page']!.visible).toEqual(['a'])
  })

  it('has no trace of what is dropped in a recorded answer', async () => {
    const { recorded } = await recordSiteOf(site, { routes })
    const kept = recorded()
    expect(kept['GET /jsonapi/list']!.body).toMatchObject({ data: [{ id: 'a', relationships: { hidden: { data: null } } }], included: [], meta: { count: 4 } })
    // One known by its fields, in an answer alone.
    expect(kept['GET /jsonapi/renamed']!.body).toEqual({ data: [] })
    for (const path of ['/jsonapi/ledgers', '/jsonapi/alone', '/router/translate-path?path=%2Fold', '/jsonapi/node/page/a/owner']) expect(kept).not.toHaveProperty([`GET ${path}`])
  })

  it('leaves out a request whose answer had something that is dropped', async () => {
    const { reads, out } = await recordSiteOf(site, {}, { requests: ['/jsonapi/list', '/jsonapi/alone', '/jsonapi/node/news'], visitor: false })
    expect(reads().map(({ request }) => request)).toEqual(['/jsonapi/node/news'])
    expect(out).toContain('Recorded requests left out, as the snapshot no longer answers them as the site did: 2')
    // The number is the one that is written, and not the one that was asked.
    expect(out.filter((line) => line.startsWith('Recorded requests: '))).toEqual(['Recorded requests: 1'])
    expect((await recordSiteOf(site, {}, { requests: ['/jsonapi/alone'] })).out).toContain('Recorded requests: 0')
    expect((await recordSiteOf(site)).out.join()).not.toContain('Recorded requests: ')
  })

  it('asks for nothing on account of what is dropped', async () => {
    const { lines, files } = await recordSiteOf(site, withDrafts({ routes, sanitize: { files: { hashNames: false } } }))
    const asked = lines().join('\n')
    expect(asked).not.toMatch(/easy_email|consumer|\/a\/owner|private\.png/)
    expect(asked).not.toContain('path=%2Fhidden')
    expect(asked).not.toContain('path=%2Fnode%2F2')
    expect(asked).toContain('path=%2Fnode%2F3')
    expect(files()).toEqual(['public.png'])
  })

  it('counts a resource as read by a visitor who reads it in one language', async () => {
    const shown = { resource: resource('node--page', 'both', { status: true }), visitor: 'none' as const, onlyIn: 'en' }
    const { resources } = await recordSiteOf({ types: { 'node--page': [shown, { resource: shown.resource, onlyIn: 'es' }] } })
    expect(ids(resources('node--page'))).toEqual(['both'])
  })
})

it('counts a private file with a status of false once, and no file as unpublished', async () => {
  const temporary = (id: string, scheme: string): Row => ({ ...row('file--file', id, { status: false, uri: { value: `${scheme}://${id}.txt`, url: `/${id}.txt` } }), visitor: 'none' })
  const { report } = await recordSiteOf({ types: { 'file--file': [temporary('shut', 'private'), temporary('open', 'public')] } }, { sanitize: { types: { 'file--file': 'seen' } } })
  const { json } = report()!
  expect(json.types.find(({ type }) => type === 'file--file')).toMatchObject({ kept: 0, unpublished: 0, left: { 'private files': 1, 'published and hidden from visitors': 1, unpublished: 0 } })
  expect(json.warnings.join()).not.toContain('Unpublished resources in the snapshot')
})

describe('the action of a type', () => {
  const pages = async (action: string) => ids((await recordSiteOf(site, withDrafts({ sanitize: { types: { 'node--*': action } } }))).resources('node--page'))

  it('keeps all of it, what is governed, what a visitor reads, or nothing', async () => {
    expect(await pages('keep')).toEqual(['a', 'hidden', 'draft'])
    expect(await pages('permitted')).toEqual(['a', 'draft'])
    expect(await pages('seen')).toEqual(['a'])
    expect(await pages('drop')).toBeUndefined()
  })

  it('drops a type by the config without asking for it, and keeps one the fallback drops', async () => {
    const { lines, out, resources } = await recordSiteOf(site, { sanitize: { types: { 'node--page': 'drop', 'acme_ledger--*': 'keep' } } })
    expect(lines().join()).not.toContain('/jsonapi/node/page')
    expect(out).toContain('  node--page: the config\'s rule node--page')
    expect(ids(resources('acme_ledger--entry'))).toEqual(['1', '2'])
  })

  it('is known from the fields of a type the site has renamed', async () => {
    const { out, resources } = await recordSiteOf({ types: { 'shop--purchase': [row('shop--purchase', '1', { order_number: '1', order_items: [] })] } })
    expect(resources('shop--purchase')).toBeUndefined()
    expect(out).toContain('  shop--purchase: its fields fit the built-in rule commerce_order--*, and 1 were read. A rule in `sanitize.types` can keep it')
  })
})

describe('a recording that is not sanitized, and one of a visitor', () => {
  it('leaves the never-read types out of every answer all the same', async () => {
    const { recorded, resources, lines } = await recordSiteOf(site, { routes }, { unsanitized: true })
    expect(ids(resources('node--page'))).toEqual(['a', 'hidden', 'draft'])
    expect(recorded()['GET /jsonapi/list']!.body).toMatchObject({ data: [{ id: 'hidden' }, { id: 'a' }], included: [] })
    expect(lines().join()).not.toMatch(/\/a\/owner|consumer/)
  })

  it('has every resource a visitor reads', async () => {
    const { resources, out } = await recordSiteOf(site, {}, { visitor: true })
    expect(ids(resources('node--page'))).toEqual(['a'])
    // Nothing says that this one is hidden, as the visitor's read is the only one.
    expect(resources('node--page')![0]!.relationships!.hidden).toEqual(to('node--page', 'hidden'))
    expect(out).toContain('Resources left out of the types that stay, as a visitor does not read them or as they are private files: 0')
  })
})
