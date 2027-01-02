/** What becomes of the resources that Drupal names as omitted, against a small Drupal that names some and gives none. */

import { afterEach, describe, expect, it } from 'vitest'
import { isNotNull } from '../src/record/access'
import { omissionsOf, withoutOmissions } from '../src/sanitize/omissions'
import { omitted, recordSiteOf, resource, row, withDrafts } from './sanitize-site'
import type { Site } from './sanitize-site'
import { closeServers } from './serve'

afterEach(closeServers)

const to = (type: string, id: string) => ({ data: { type, id } })
const a = resource('node--page', 'a', { drupal_internal__nid: 1, status: true }, { next: to('node--page', 'unread') })
const none = { visitor: 'none' as const }
const PAGE = '/jsonapi/node/page'
const lists = {
  '/jsonapi/draft': omitted(`${PAGE}/unread`),
  '/jsonapi/block': omitted('/jsonapi/block/block/shut'),
  '/jsonapi/spanish': omitted('/es/jsonapi/block/block/shut'),
  '/jsonapi/both': omitted(`${PAGE}/unread`, '/jsonapi/block/block/shut'),
  '/jsonapi/dropped': omitted('/jsonapi/key/key/k'),
  '/jsonapi/skipped': omitted('/jsonapi/acme/skipped/s'),
  '/jsonapi/unknown': omitted('/elsewhere/u'),
  '/jsonapi/known': omitted(`${PAGE}/draft`),
  '/jsonapi/hidden': omitted(`${PAGE}/hidden`),
}
const site: Site = {
  types: {
    'node--page': [{ resource: a }, { ...row('node--page', 'draft', { drupal_internal__nid: 2, status: false }), ...none }, { ...row('node--page', 'hidden', { drupal_internal__nid: 3, status: true }), ...none }],
    'block--block': [row('block--block', 'open', { drupal_internal__id: 'open', dependencies: {} })],
    'key--key': [], 'acme--skipped': [],
  },
  config: ['block--block'],
  omits: { 'node--page': ['unread'], 'block--block': ['shut'] },
  more: Object.fromEntries(Object.entries(lists).map(([path, meta]) => [path, { body: { data: [], meta } }])),
}
const config = { skipTypes: ['acme--skipped'], routes: Object.keys(lists) }
const run = (more: Record<string, unknown> = {}, options: Parameters<typeof recordSiteOf>[2] = {}) => recordSiteOf(site, withDrafts({ ...config, ...more }), { requests: Object.keys(lists), ...options })
const asked = ({ reads }: Awaited<ReturnType<typeof run>>) => reads().map(({ request }) => request)
const namedBy = ({ recorded }: Awaited<ReturnType<typeof run>>, path: string) => omissionsOf(recorded()[`GET ${path}`]!.body)

describe('a resource that Drupal names and nobody reads', () => {
  it('is left out where its type is not kept whole, as nothing tells what it is', async () => {
    const recording = await run()
    expect(recording.code, recording.out.join('\n')).toBe(0)
    expect(recording.everything()).not.toContain('unread')
    expect(recording.resources('node--page')!.map(({ id }) => id)).toEqual(['a', 'draft'])
    expect(recording.resources('node--page')![0]!.relationships!.next).toEqual({ data: null })
    expect(recording.access()['node--page']).toMatchObject({ phantom: [], omitted: [] })
  })

  it('stays where its type is kept whole, by the table or by the config', async () => {
    expect((await run()).access()['block--block']).toMatchObject({ phantom: ['shut'], omitted: ['shut'] })
    const { access, resources } = await run({ sanitize: { types: { 'node--*': 'keep' } } })
    expect(access()['node--page']).toMatchObject({ phantom: ['unread'], omitted: ['unread'] })
    expect(resources('node--page')!.at(-1)).toEqual({ type: 'node--page', id: 'unread' })
  })

  it('is one like any other where a visitor reads it and the administrator does not', async () => {
    const first = `${PAGE}?page%5Blimit%5D=50`
    const seen = resource('node--page', 'unread', { drupal_internal__nid: 9, status: true, title: 'Open' })
    const more = { ...site.more, [first]: (admin: boolean) => ({ body: admin ? { data: [a], meta: omitted(`${PAGE}/unread`) } : { data: [a, seen] } }) }
    const recording = await recordSiteOf({ ...site, more }, withDrafts({ ...config, languages: { en: '' } }), { requests: [] })
    expect(recording.code, recording.out.join('\n')).toBe(0)
    expect(recording.resources('node--page')!.map(({ id, attributes }) => [id, attributes?.title])).toEqual([['a', undefined], ['unread', 'Open']])
    expect(recording.access()['node--page']).toMatchObject({ visible: ['a', 'unread'], phantom: ['unread'] })
    // The block is the only one whose data is lacking.
    expect(recording.report()!.json.lacks).toContainEqual(expect.stringContaining('JSON:API names and does not give: 1.'))
  })

  it('is counted in the report, apart from those that were read', async () => {
    const { json, markdown } = (await run()).report()!
    expect(json.types.find(({ type }) => type === 'node--page')).toMatchObject({ read: 3, left: { 'published and hidden from visitors': 1, unpublished: 0, 'named by Drupal and read by nobody': 1 } })
    expect(json.types.find(({ type }) => type === 'block--block')!.left).toEqual({ 'published and hidden from visitors': 0, unpublished: 0 })
    // The one that stays is the only one whose data is lacking.
    expect(json.lacks).toContainEqual(expect.stringContaining('JSON:API names and does not give: 1.'))
    expect(markdown).toContain('1 named by Drupal and read by nobody')
  })
})

describe('a visitor-level recording', () => {
  const visitor = { visitor: true }

  it('has what Drupal names, as one that an administrator reads too has of what nobody may read', async () => {
    const [seen, both] = [await run({}, visitor), await run()]
    for (const langcode of ['en', 'es']) {
      expect(seen.access(langcode)['block--block']).toEqual(both.access(langcode)['block--block'])
      expect(seen.resources('block--block', langcode)).toEqual(both.resources('block--block', langcode))
    }
    expect(seen.access()['block--block']).toEqual({ omitted: ['shut'], phantom: ['shut'] })
    expect(seen.resources('block--block')!.at(-1)).toEqual({ type: 'block--block', id: 'shut' })
  })

  it('drops the names of a type that is not kept whole, and says how many', async () => {
    const recording = await run({}, visitor)
    expect(recording.everything()).not.toContain('unread')
    expect(recording.resources('node--page')!.map(({ id }) => id)).toEqual(['a'])
    expect(asked(recording)).toEqual(['/jsonapi/block', '/jsonapi/spanish'])
    expect(recording.out).toContain('  node--page: 1 omitted for this reader, and without data, so no filter finds it')
    expect((await run({}, { ...visitor, unsanitized: true })).access()['node--page']).toEqual({ omitted: ['unread'], phantom: ['unread'] })
  })

  it('has the names of a type that it can read nothing of', async () => {
    const { access, resources, report } = await recordSiteOf({ types: { 'block--block': [] }, omits: { 'block--block': ['shut'] } }, {}, visitor)
    expect(access()).toEqual({ 'block--block': { omitted: ['shut'], phantom: ['shut'] } })
    expect(resources('block--block')).toEqual([{ type: 'block--block', id: 'shut' }])
    expect(report()!.json.types).toMatchObject([{ type: 'block--block', read: 0, kept: 0 }])
  })

  it('does not take one for a phantom that it reads after all, and keeps what it knows of the filters', async () => {
    const page = { body: { data: [a], meta: omitted(`${PAGE}/a`) } }
    const guard = { body: { data: [] } }
    const { access, resources } = await recordSiteOf({ ...site, more: { [`${PAGE}?page%5Blimit%5D=50`]: page, [`${PAGE}?${isNotNull('id')}`]: guard } }, {}, visitor)
    expect(access()['node--page']).toEqual({ unfilterable: true, omitted: ['a'] })
    expect(resources('node--page')).toHaveLength(1)
  })

  it('has no such record where Drupal names none', async () => {
    const { access } = await recordSiteOf({ ...site, omits: {} }, {}, visitor)
    expect(access()).toEqual({})
  })
})

describe('an answer that names what it omits', () => {
  it('is left out of the requests when it names one that is left out, whatever else it has', async () => {
    const recording = await run()
    expect(asked(recording)).toEqual(['/jsonapi/block', '/jsonapi/spanish', '/jsonapi/known'])
    expect(recording.out).toContain('  6: its answer had something that is left out, or counted or filtered by it')
  })

  it('loses those names as a route, which the mock has to answer', async () => {
    const recording = await run()
    expect(namedBy(recording, '/jsonapi/both')).toEqual(['/jsonapi/block/block/shut'])
    expect(namedBy(recording, '/jsonapi/known')).toEqual([`${PAGE}/draft`])
    for (const path of ['/jsonapi/draft', '/jsonapi/dropped', '/jsonapi/skipped', '/jsonapi/unknown', '/jsonapi/hidden']) expect(recording.recorded()[`GET ${path}`]!.body).toEqual({ data: [] })
  })

  it('stays as it was in a recording that is not sanitized, but for the types that no recording has', async () => {
    const recording = await run({}, { unsanitized: true })
    expect(asked(recording)).toEqual(Object.keys(lists))
    for (const [path, meta] of Object.entries(lists)) {
      expect(namedBy(recording, path)).toEqual(path === '/jsonapi/skipped' ? [] : omissionsOf({ meta }))
    }
  })

  it('loses the names of those types in a list of documents too, and stays a list', async () => {
    const more = { '/list': { body: [{ data: [], meta: lists['/jsonapi/skipped'] }] } }
    const { recorded } = await recordSiteOf({ ...site, more }, { ...config, routes: ['/list'] }, { unsanitized: true })
    expect(recorded()['GET /list']!.body).toEqual([{ data: [] }])
  })
})

describe('the names in a body', () => {
  const body = { data: [], meta: { count: 1, ...omitted('/x/1', '/x/2') }, more: [{ meta: omitted('/x/3') }] }

  it('are found at any depth, without the help beside them', () => {
    expect(omissionsOf(body)).toEqual(['/x/1', '/x/2', '/x/3'])
    for (const other of ['text', null, { meta: { omitted: 'x' } }, { meta: { omitted: { links: null } } }, { meta: { omitted: { links: { 'item--1': 'x' } } } }]) expect(omissionsOf(other)).toEqual([])
  })

  it('are taken out, and the list goes with its last one', () => {
    expect(withoutOmissions(body, (href) => href !== '/x/2')).toMatchObject({ data: [], meta: { count: 1, omitted: { links: { help: {}, 'item--1': { href: '/x/2' } } } }, more: [{}] })
    expect(withoutOmissions(body, () => true)).toEqual({ data: [], meta: { count: 1 }, more: [{}] })
    expect(withoutOmissions(body, () => false)).toBe(body)
  })
})
