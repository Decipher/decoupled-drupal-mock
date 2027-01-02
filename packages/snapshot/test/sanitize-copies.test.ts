/**
 * The proof that a replaced value is gone from the places that write it in another way: in a link, as a number, in
 * configuration or in a document of a module's own. Each site has one made-up value and a copy of it.
 */

import { afterEach, describe, expect, it } from 'vitest'
import { closeServers } from './serve'
import type { Answer } from './serve'
import { recordSiteOf, resource, row } from './sanitize-site'
import type { Row, Site } from './sanitize-site'

afterEach(closeServers)

const to = (type: string, id: string, target?: number) => ({ data: { type, id, ...(target === undefined ? {} : { meta: { drupal_internal__target_id: target } }) } })
const account = (id: string, uid: number, attributes: Record<string, unknown>, relationships: Record<string, unknown> = {}): Row =>
  ({ resource: resource('user--user', id, { drupal_internal__uid: uid, preferred_langcode: 'en', ...attributes }, relationships), visitor: resource('user--user', id, { display_name: attributes.name }) })
const page = (attributes: Record<string, unknown>, relationships: Record<string, unknown> = {}): Row => row('node--page', 'a', { drupal_internal__nid: 1, status: true, ...attributes }, { uid: to('user--user', 'sam', 7), ...relationships })
const view = (attributes: Record<string, unknown>): Row => row('view--view', 'v', { drupal_internal__id: 'v', status: true, dependencies: {}, ...attributes })

/** Records a site in one language, and gives what the run did. */
const record = async (site: Site, config: Record<string, unknown> = {}, options: Parameters<typeof recordSiteOf>[2] = {}) => {
  const done = await recordSiteOf(site, { languages: { en: '' }, ...config }, options)
  expect(done.code, done.out.join('\n')).toBe(0)
  return done
}

/** What is written and printed of a site, left as it was read and sanitized. The first shows that the copy would be there. */
const both = async (site: Site, config: Record<string, unknown> = {}): Promise<[string, string]> => [
  (await record(site, config, { unsanitized: true })).everything(),
  (await record(site, config)).everything(),
]

/** A value of more than 200 characters, with signs that a link encodes. */
const LONG = `planted+/=${'k3y+/='.repeat(40)}`

describe('a name of one word', () => {
  it('is gone from a link that encodes it, in either case of the encoding', async () => {
    const encoded = encodeURIComponent('Müller')
    const lower = encoded.replace(/%../g, (sign) => sign.toLowerCase())
    const site: Site = { types: { 'node--page': [page({ body: `See /search?by=Müller and /search?by=${encoded} or /search?by=${lower}` })], 'user--user': [account('sam', 7, { name: 'Müller' })] } }
    const [before, after] = await both(site)
    expect(before).toContain(`by=${encoded}`)
    for (const form of ['Müller', encoded, lower]) expect(after).not.toContain(form)
    expect(after).toContain('See /search?by=user-7 and /search?by=user-7 or /search?by=user-7')
  })

  it('is gone for each of two accounts that write it in another case', async () => {
    const site: Site = { types: { 'node--page': [page({ body: 'By Greenhouse and GREENHOUSE' }, { field_people: { data: [to('user--user', 'pat', 8).data] } })], 'user--user': [account('sam', 7, { name: 'Greenhouse' }), account('pat', 8, { name: 'GREENHOUSE' })] } }
    const { resources, everything } = await record(site)
    expect(resources('node--page')![0]!.attributes!.body).toBe('By user-7 and user-8')
    expect(everything()).not.toMatch(/greenhouse/i)
  })
})

describe('a value of more than 200 characters', () => {
  it('is gone from content in each way it is written', async () => {
    const encoded = encodeURIComponent(LONG)
    const site: Site = { types: { 'node--page': [page({ body: `/a?k=${encoded}`, field_low: `/a?k=${encoded.toLowerCase()}`, field_raw: `Use ${LONG}` })], 'user--user': [account('sam', 7, { name: 'Sam Planted', field_key: LONG })] } }
    const [before, after] = await both(site)
    expect(before).toContain(encoded)
    expect(after).not.toMatch(/k3y/)
  })

  it('is gone from another key of configuration', async () => {
    const site: Site = { types: { 'view--view': [view({ display: { api_token: LONG, note: `Bearer ${LONG}`, link: `/a?k=${encodeURIComponent(LONG)}` } })] }, config: ['view--view'] }
    const { everything, resources } = await record(site)
    expect(everything()).not.toMatch(/k3y/)
    expect(resources('view--view')![0]!.attributes!.display).toEqual({ api_token: '<redacted>', note: 'Bearer <redacted>', link: '/a?k=%3Credacted%3E' })
  })
})

describe('a secret that is held more than once', () => {
  const key = 'planted-key-1'
  const holder = (id: string): Row => row('view--view', id, { drupal_internal__id: id, status: true, dependencies: {}, display: { api_token: key, note: `Bearer ${key}` } })

  it.each([
    ['by two views', { 'view--view': [holder('v'), holder('w')] }],
    ['by a view and an account', { 'user--user': [account('sam', 7, { name: 'Sam Planted', field_key: key })], 'view--view': [holder('v')] }],
    ['by an account and a view', { 'view--view': [holder('v')], 'user--user': [account('sam', 7, { name: 'Sam Planted', field_key: key })] }],
  ])('is gone from content and from configuration when it is held %s', async (_, types) => {
    const [before, after] = await both({ types: { 'node--page': [page({ body: `Use ${key}` })], ...types }, config: ['view--view'] })
    expect(before).toContain(`Use ${key}`)
    expect(after).not.toContain(key)
  })
})

describe('a secret that is a number', () => {
  it('is gone from a text and from another number', async () => {
    const site: Site = {
      types: { 'view--view': [view({ display: { api_token: 912345678, note: 'token=912345678', port: 912345679 } })] },
      config: ['view--view'],
      more: { '/status': { body: { message: 'token=912345678', given: 912345678, count: 3 } } },
    }
    const [before, after] = await both(site, { routes: ['/status'] })
    expect(before).toContain('token=912345678')
    expect(after).not.toContain('912345678')
    expect(after).toContain('"message":"token=0","given":0,"count":3')
    expect(after).toContain('"port":912345679')
  })
})

describe('configuration whose probe failed', () => {
  const failing = (answer: Answer): Site => ({
    types: { 'view--view': [view({ display: { default: { api_key: 'planted-view-key' } } }), { ...view({}), resource: resource('view--view', 'off', { drupal_internal__id: 'off', status: false, dependencies: {} }), visitor: 'none' }] },
    more: { '/jsonapi/view/view?filter%5Bid.decoupled_drupal_mock%5D=x': answer },
  })

  it.each([500, 403])('is known by its dependencies when the site answered %d', async (status) => {
    const { everything, report } = await record(failing({ status, body: { errors: [{ status: String(status), detail: 'Broken.' }] } }))
    expect(everything()).not.toContain('planted')
    // `status` says that a view is off, and not that it is unpublished.
    expect(report()!.json.types).toContainEqual(expect.objectContaining({ type: 'view--view', unpublished: 0 }))
  })

  it('is not taken for it when Drupal answered as it does for content', async () => {
    const { resources } = await record({ types: { 'node--page': [page({ dependencies: 'x', body: 'By Sam Planted' })], 'user--user': [account('sam', 7, { name: 'Sam Planted' })] } })
    expect(resources('node--page')![0]!.attributes!.body).toBe('By user-7')
  })
})

describe('a key in a document of a module', () => {
  it('is swept where it stands for a field, and is not printed', async () => {
    const book = { type: 'address-book', id: 'b', attributes: { 'sam@planted.test': 'By Sam Planted', 'pat@planted.test': 'By Sam Planted' } }
    const site: Site = { types: { 'node--page': [page({ field_books: { book } })], 'user--user': [account('sam', 7, { name: 'Sam Planted', mail: 'sam@planted.test' })] } }
    const { resources, out, report } = await record(site)
    // Nobody with an account has the second address, so it stays in the snapshot. The report only says where it is.
    expect(resources('node--page')![0]!.attributes!.field_books).toEqual({ book: { ...book, attributes: { 'user-7@example.com': 'By user-7', 'pat@planted.test': 'By user-7' } } })
    expect([...out, report()!.markdown, JSON.stringify(report()!.json)].join('\n')).not.toMatch(/planted/i)
    expect(report()!.json.sweep.hits.replaced).toMatchObject({ 'address-book.*': 2 })
  })

  it('is no word of the site, which a name would then be left for, and is not printed when it is a text', async () => {
    const book = { type: 'address-book', id: 'b', attributes: { 'Greenhouse and Pat Planted': 'By Greenhouse' } }
    const site: Site = { types: { 'node--page': [page({ body: 'By Greenhouse', field_books: { book } })], 'user--user': [account('sam', 7, { name: 'Greenhouse' })] } }
    const { resources, out, report } = await record(site)
    expect(resources('node--page')![0]!.attributes).toMatchObject({ body: 'By user-7', field_books: { book: { attributes: { 'user-7 and Pat Planted': 'By user-7' } } } })
    expect([...out, report()!.markdown, JSON.stringify(report()!.json)].join('\n')).not.toMatch(/planted|greenhouse/i)
  })
})

describe('a property that a rule of the config keeps', () => {
  const text = { value: 'By Sam Planted', format: 'plain', processed: '<p>By Sam Planted</p>' }
  const site: Site = { types: { 'node--page': [page({ body: text, field_list: [text, text] })], 'user--user': [account('sam', 7, { name: 'Sam Planted' })] } }

  it('is not swept, and the properties beside it are', async () => {
    const { resources, report } = await record(site, { sanitize: { fields: { 'node--page.body.value': 'keep', 'node--page.field_list.value': 'keep' } } })
    const swept = { ...text, processed: '<p>By user-7</p>' }
    expect(resources('node--page')![0]!.attributes).toMatchObject({ body: swept, field_list: [swept, swept] })
    expect(report()!.json.keptByRule).toEqual([{ field: 'node--page.body.value', count: 1 }, { field: 'node--page.field_list.value', count: 1 }])
  })
})

describe('the picture of an account', () => {
  it('is fetched when a resource that only a route has refers to it too', async () => {
    const url = '/sites/default/files/x.png'
    const site: Site = {
      types: { 'node--page': [page({})], 'user--user': [account('sam', 7, { name: 'Sam Planted' }, { user_picture: to('file--file', 'x') })], 'file--file': [row('file--file', 'x', { uri: { url } })] },
      more: { [url]: { body: 'image' }, '/shop': { body: { item: resource('order_item--gift', 'g', {}, { field_image: to('file--file', 'x') }) } }, '/empty': { body: {} } },
    }
    expect((await record(site, { routes: ['/shop'] })).files()).toEqual([expect.stringMatching(/\.png$/)])
    expect((await record(site, { routes: ['/empty'] })).files()).toEqual([])
  })
})
