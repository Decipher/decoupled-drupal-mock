import { afterEach, describe, expect, it } from 'vitest'
import type { Resource } from 'decoupled-drupal-mock'
import { askedPaths, askedTypes, heldDropped, judgeQuery, placeOf, relationsOf } from '../src/sanitize/requests'
import { closeServers } from './serve'
import { recordSiteOf, resource, row } from './sanitize-site'
import type { Row, Site } from './sanitize-site'

afterEach(closeServers)

const to = (type: string, id: string) => ({ data: { type, id } })
const resources: Resource[] = [
  resource('node--page', 'a', {}, { uid: to('user--user', 'sam'), tags: { data: [{ type: 'taxonomy_term--tags', id: 't' }] }, none: { data: null } }),
  resource('taxonomy_term--tags', 't', {}, { uid: to('user--user', 'sam'), parent: { data: [{ type: 'node--page', id: 'a' }] } }),
  resource('user--user', 'sam'),
]
const relations = relationsOf(resources)
const rules = { relations, emptied: new Set(['node--page.owner']), replaced: new Map([['user--user', new Set(['name', 'mail'])], ['node--page', new Set(['settings.token'])]]), isSkipped: (type: string) => type === 'taxonomy_term--tags' }

describe('the paths a query goes by', () => {
  it.each([
    ['sort=-name,created', ['name', 'created']],
    ['sort[a][path]=name&sort[a][direction]=DESC&sort[b]=-title', ['name', 'title']],
    ['filter[name]=x&filter[t][condition][path]=uid.name&filter[t][condition][value]=x', ['name', 'uid.name']],
    ['filter[g][group][conjunction]=OR&page[limit]=2&include=uid', []],
    // Drupal refuses this one, and what it names is still known.
    ['filter[name][operator]=NOPE&filter[name][value]=x', ['name']],
    ['', []],
  ])('of %s are %j', (search, paths) => { expect(askedPaths(search)).toEqual(paths) })
})

describe('a query', () => {
  it.each([
    ['sort=name', 'user--user', 'replaced'],
    ['sort=name.value', 'user--user', 'replaced'],
    ['filter[uid.name]=x', 'node--page', 'replaced'],
    ['filter[uid.entity:user.name]=x', 'node--page', 'replaced'],
    ['filter[parent.0.entity.uid.mail]=x', 'taxonomy_term--tags', 'replaced'],
    ['filter[tags.0.entity.uid.mail]=x', 'node--page', 'dropped'],
    ['filter[settings]=x', 'node--page', 'replaced'],
    ['filter[owner.id]=x', 'node--page', 'dropped'],
    ['filter[tags.name]=x', 'node--page', 'dropped'],
    ['filter[tags.0.entity:taxonomy_term.id]=x', 'node--page', 'dropped'],
    ['filter[tags.0.meta.drupal_internal__target_id]=1&filter[tags.id]=t', 'node--page', undefined],
    // One that asks for the type itself goes by nothing that leads to it.
    ['sort=name', 'taxonomy_term--tags', undefined],
    ['filter[uid.entity:node.name]=x', 'node--page', undefined],
    ['filter[settings.other]=x', 'node--page', undefined],
    ['sort=names', 'user--user', undefined],
    ['sort=title&filter[uid.id]=sam', 'node--page', undefined],
  ])('%s of %s is left out for: %s', (search, type, reason) => { expect(judgeQuery(search, [type], rules)).toBe(reason) })
})

describe('the types a request asks for', () => {
  const collections = [{ lang: '/es', isDefault: true, paths: { 'node--page': '/es/jsonapi/node/page', 'user--user': '/es/people' } }]
  it.each([
    ['/es/jsonapi/node/page', {}, ['node--page']],
    ['/jsonapi/node/page', {}, ['node--page']],
    ['/es/people/sam', {}, ['user--user']],
    ['/es/jsonapi/node/page/', {}, ['node--page']],
    ['/es/jsonapi/node/page/a/', {}, ['node--page']],
    ['/es/jsonapi/node/page/a/tags', {}, ['taxonomy_term--tags']],
    ['/es/jsonapi/node/page/a/nothing', {}, []],
    ['/mine', { data: [resource('user--user', 'sam'), resource('user--user', 'pat')] }, ['user--user']],
    ['/mine', 'text', ['node--page', 'taxonomy_term--tags', 'user--user']],
  ])('of %s are told by its path, or by its answer', (path, body, types) => { expect(askedTypes(path, body, collections, relations)).toEqual(types) })

  const PATH = '/jsonapi/node/page'
  const at = (lang: string, isDefault: boolean) => ({ lang, isDefault, paths: { 'node--page': `${lang}${PATH}` } })
  it.each([
    ['is of the default one, which has no prefix', [at('/es', false), at('', true)], ''],
    ['is of the default one, which has a prefix too', [at('/es', false), at('/en', true)], '/en'],
    ['is of the one without a prefix, though another is the default', [at('/en', true), at('', false)], ''],
    ['is of none where the default one lacks the type', [at('/es', false), { ...at('', true), paths: {} }], undefined],
  ])('without the prefix of a language %s, in any order', (_, languages, lang) => {
    for (const order of [languages, [...languages].reverse()]) {
      expect(placeOf(PATH, order)?.lang).toBe(lang)
      expect(placeOf(`/es${PATH}/a`, order)).toEqual(languages[0]!.lang === '/es' ? { lang: '/es', type: 'node--page', id: 'a', field: undefined } : undefined)
    }
  })
})

describe('an answer', () => {
  const held = (body: unknown, asked?: string[]): boolean => heldDropped(body, ({ id }) => id === 'gone', (type) => type === 'node--page', asked)
  const [page, , sam] = resources

  it.each([
    ['a dropped resource beside others', { data: [page, resource('node--page', 'gone')] }, true],
    ['one in a document of a module', { carts: [{ item: resource('order', 'gone') }] }, true],
    ['a next page of a type that lost some', { data: [page], links: { next: { href: '/' } } }, true],
    ['a page before it of such a type', { data: [page], links: { prev: { href: '/' } } }, true],
    ['a count of such a type', { data: [page], meta: { count: 1 } }, true],
    ['what it omits of such a type', { data: [page], meta: { omitted: {} } }, true],
    ['a count of a type that lost none', { data: [sam], meta: { count: 1 }, links: { next: { href: '/' } } }, false],
    ['a whole page', { data: [page], links: { self: { href: '/' } }, meta: {} }, false],
    ['a reference to a dropped one', { data: resource('node--page', 'a', {}, { uid: to('user--user', 'gone') }) }, false],
    ['text', 'gone', false],
  ])('with %s', (_, body, expected) => { expect(held(body)).toBe(expected) })

  it.each([
    [{ data: [], links: { next: { href: '/' } } }, true],
    [{ data: [], links: { prev: { href: '/' } } }, true],
    [{ data: [], meta: { count: 1 } }, true],
    [{ data: [], meta: { count: 0 } }, false],
    [{ data: [], meta: { omitted: {} } }, false],
    [{ data: [] }, false],
  ])('with nothing on its page goes by the type that was asked for: %j', (body, expected) => {
    expect(held(body, ['node--page'])).toBe(expected)
    expect(held(body, ['user--user'])).toBe(false)
  })
})

describe('a recording of requests', () => {
  const by = { uid: { data: { type: 'user--user', id: 'sam', meta: { drupal_internal__target_id: 7 } } } }
  const sam: Row = { resource: resource('user--user', 'sam', { drupal_internal__uid: 7, name: 'Sam Planted', mail: 'sam@planted.test', preferred_langcode: 'en' }), visitor: resource('user--user', 'sam', { display_name: 'Sam Planted' }) }
  const page = row('node--page', 'a', { drupal_internal__nid: 1, title: 'By Sam Planted', body: 'Text' }, by)
  const left = { '/jsonapi/user/user?sort=name': [], '/jsonapi/node/page?sort=title': [page.resource], '/jsonapi/node/page?filter%5Bbody%5D=Sam%20Planted': [], '/jsonapi/node/page?filter%5Buid.name%5D=editor': [] }
  const kept = { '/jsonapi/node/page?sort=body': [page.resource], '/jsonapi/node/page?include=uid': [page.resource] }
  const site: Site = { types: { 'node--page': [page], 'user--user': [sam] }, more: Object.fromEntries(Object.entries({ ...left, ...kept }).map(([path, data]) => [path, { body: { data } }])) }

  it('leaves out a page that the hidden resource before it moves', async () => {
    const hidden: Row = { resource: resource('node--page', 'hidden', { status: true }), visitor: 'none' }
    const pages: Record<string, unknown> = {
      '/jsonapi/node/page?page%5Boffset%5D=1&page%5Blimit%5D=1': { data: [page.resource], links: { prev: { href: '/' } } },
      '/jsonapi/node/page?page%5Boffset%5D=9': { data: [], links: { prev: { href: '/' } } },
      '/jsonapi/user/user?page%5Boffset%5D=9': { data: [] },
    }
    const { reads } = await recordSiteOf({ types: { 'node--page': [hidden, page], 'user--user': [sam] }, more: Object.fromEntries(Object.entries(pages).map(([path, body]) => [path, { body }])) }, {}, { requests: Object.keys(pages) })
    expect(reads().map(({ request }) => request)).toEqual(['/jsonapi/user/user?page%5Boffset%5D=9'])
  })

  it('leaves out those by a replaced or a swept field, and those that name somebody', async () => {
    const { reads, out, everything } = await recordSiteOf(site, {}, { requests: [...Object.keys(left), ...Object.keys(kept)] })
    expect(reads().map(({ request }) => request)).toEqual(Object.keys(kept))
    expect(reads()[0]!.body).toMatchObject({ data: [{ attributes: { title: 'By user-7' } }] })
    expect(out).toContain('  3: it filters or sorts by a field with a replaced value')
    expect(out).toContain('  1: its URL has a value that was replaced')
    expect(everything()).not.toMatch(/planted/i)
  })

  it('has no file for them when none is left', async () => {
    const { reads } = await recordSiteOf(site, {}, { requests: Object.keys(left) })
    expect(reads()).toBeUndefined()
  })
})
