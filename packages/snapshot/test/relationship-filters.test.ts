/**
 * What becomes of a recorded request that filters a list by what a relationship leads to: by the UUID of the target, or by
 * its internal id. Sanitizing can empty such a relationship, and what is left has to be answered as the site answered it.
 */

import { join } from 'node:path'
import { createDrupal } from 'decoupled-drupal-mock'
import type { Document, Resource } from 'decoupled-drupal-mock'
import { loadDump } from 'decoupled-drupal-mock/node'
import { afterEach, describe, expect, it } from 'vitest'
import { omitted, recordSiteOf, resource, row } from './sanitize-site'
import type { Row, Site } from './sanitize-site'
import { closeServers } from './serve'

afterEach(closeServers)

const PAGE = 'node--page'
const TAG = 'taxonomy_term--tags'
const to = (type: string, id: string, internal: number) => ({ data: { type, id, meta: { drupal_internal__target_id: internal } } })
const none = (given: Row): Row => ({ ...given, visitor: 'none' })
const page = (id: string, nid: number, relationships: Record<string, unknown>): Row => row(PAGE, id, { drupal_internal__nid: nid, title: `Page ${nid}`, status: true }, relationships)
const tag = (id: string, tid: number): Row => row(TAG, id, { drupal_internal__tid: tid, name: `Tag ${tid}`, status: true })
const account = (id: string, uid: number): Row => ({ resource: resource('user--user', id, { drupal_internal__uid: uid, name: `planted ${id}`, mail: `${id}@planted.test`, preferred_langcode: 'en' }), visitor: resource('user--user', id, { display_name: `planted ${id}` }) })

/** A tag that a visitor reads and one they do not, a type that a rule can drop, and two accounts. Only a hidden page has the last tag and the last account. */
const types: Site['types'] = {
  [PAGE]: [
    page('a', 1, { field_tag: to(TAG, 'open', 11), field_note: to('acme--note', 'note', 21), field_lone: to(TAG, 'open', 11), uid: to('user--user', 'ann', 31) }),
    page('b', 2, { field_tag: to(TAG, 'shut', 12), field_note: { data: null }, field_lone: { data: null }, uid: to('user--user', 'ann', 31) }),
    none(page('hidden', 3, { field_tag: { data: null }, field_note: { data: null }, field_lone: to(TAG, 'shut', 12), uid: to('user--user', 'bo', 32) })),
  ],
  [TAG]: [tag('open', 11), none(tag('shut', 12))],
  'acme--note': [row('acme--note', 'note', { title: 'Note' })],
  'user--user': [account('ann', 31), account('bo', 32)],
}

/** The two shapes of the filter, and the first in its long form. */
const shapes = (field: string, id: string, internal: number): string[] => [
  `filter[${field}.id]=${id}`,
  `filter[${field}.meta.drupal_internal__target_id]=${internal}`,
  `filter[t][condition][path]=${field}.id&filter[t][condition][value]=${id}`,
].map((query) => `/jsonapi/node/page?${query}`)

/**
 * Records some requests, each answered with the pages it is given with.
 *
 * @returns The requests that are left, each with the ids the mock answers it with, and the recording.
 */
const run = async (requests: Record<string, string[]>, visitor: boolean, config: Record<string, unknown> = {}, meta?: unknown) => {
  const pageOf = (id: string): Resource => types[PAGE]!.find(({ resource }) => resource.id === id)!.resource
  const more = Object.fromEntries(Object.entries(requests).map(([path, ids]) => [path, { body: { data: ids.map(pageOf), ...(meta ? { meta } : {}) } }]))
  const recording = await recordSiteOf({ types, more }, { languages: { en: '' }, ...config }, { visitor, requests: Object.keys(requests) })
  expect(recording.code, recording.out.join('\n')).toBe(0)
  const drupal = createDrupal(loadDump(join(recording.folder, 'dump')))
  const answered = Object.fromEntries((recording.reads() ?? []).map(({ request }) => [request, ((drupal.handle('GET', request).body as Document).data as Resource[]).map(({ id }) => id)]))
  return { ...recording, answered }
}
const answers = (paths: string[], ids: string[]): Record<string, string[]> => Object.fromEntries(paths.map((path) => [path, ids]))
const DROPPED = 'its answer had something that is left out, or counted or filtered by it'
const readers: Array<[string, boolean]> = [['a visitor', true], ['an administrator', false]]

describe.each(readers)('a request that filters by the target of a relationship, in a recording of %s', (_, visitor) => {
  it('stays where the target does, and the mock answers it as the site did', async () => {
    const requests = answers(shapes('field_lone', 'open', 11), ['a'])
    expect((await run(requests, visitor)).answered).toEqual(requests)
  })

  it('is left out where a rule drops the type of the target, whether its answer had a page or none', async () => {
    const dropped = { sanitize: { types: { 'acme--note': 'drop' } } }
    for (const ids of [['a'], []]) {
      const { answered, out, resources } = await run(answers(shapes('field_note', 'note', 21), ids), visitor, dropped)
      expect(resources(PAGE)![0]!.relationships!.field_note).toEqual({ data: null })
      expect(answered).toEqual({})
      expect(out).toContain(`  3: ${DROPPED}`)
    }
  })

  it('stays where the config skips the type of the target, as the reference to it does', async () => {
    const requests = answers(shapes('field_note', 'note', 21), ['a'])
    expect((await run(requests, visitor, { skipTypes: ['acme--note'] })).answered).toEqual(requests)
  })

  it('stays for an account that is kept, whose name is replaced and whose ids are not', async () => {
    const requests = answers(shapes('uid', 'ann', 31), ['a', 'b'])
    const { answered, reads, everything } = await run(requests, visitor)
    expect(answered).toEqual(requests)
    expect(reads()[0]!.body).toMatchObject({ data: [{ relationships: { uid: to('user--user', 'ann', 31) } }, {}] })
    expect(everything()).not.toContain('planted')
  })

  it('is left out for an account where no account is kept', async () => {
    const { answered, out } = await run(answers(shapes('uid', 'ann', 31), ['a', 'b']), visitor, { sanitize: { users: { keep: 'none' } } })
    expect(answered).toEqual({})
    expect(out).toContain(`  3: ${DROPPED}`)
  })

  it('is left out by a rule that empties the relationship', async () => {
    const { answered, out } = await run(answers(shapes('field_lone', 'open', 11), ['a']), visitor, { sanitize: { fields: { [`${PAGE}.field_lone`]: 'null' } } })
    expect(answered).toEqual({})
    expect(out).toContain('  3: it filters or sorts by a field with a replaced value')
  })
})

describe('a request that filters by a target the visitor does not read', () => {
  it('is left out where a page that stays had it, by its own value and by any other', async () => {
    const { answered, out } = await run({ ...answers(shapes('field_tag', 'shut', 12), []), ...answers(shapes('field_tag', 'open', 11), ['a']) }, false)
    expect(answered).toEqual({})
    expect(out).toContain(`  6: ${DROPPED}`)
  })

  it('stays where only what is left out had it, as the site found nothing and the mock finds nothing', async () => {
    const requests = { ...answers(shapes('field_lone', 'shut', 12), []), ...answers(shapes('uid', 'bo', 32), []) }
    const { answered, resources } = await run(requests, false)
    expect(resources('user--user')!.map(({ id }) => id)).toEqual(['ann'])
    expect(answered).toEqual(requests)
  })

  it('is left out where the site named what it omitted', async () => {
    const { answered, out } = await run(answers(shapes('field_lone', 'shut', 12), []), false, {}, omitted('/jsonapi/node/page/hidden'))
    expect(answered).toEqual({})
    expect(out).toContain(`  3: ${DROPPED}`)
  })
})

describe('a request that goes by a field of a type the config skips', () => {
  const skipTypes = ['acme--*']
  /** Drupal gives page `a` alone to each, as it is the one with that note. */
  const filters = [
    'filter[field_note.title]=Note',
    'filter[t][condition][path]=field_note.entity:acme.title&filter[t][condition][value]=Note',
    'filter[field_note.entity.id]=note',
    'filter[t][condition][path]=field_note.title&filter[t][condition][operator]=IS NOT NULL',
  ].map((query) => `/jsonapi/node/page?${query}`)

  it('would get an empty list from the mock, as the snapshot has no resource to read the field of', async () => {
    const ask = async (config: Record<string, unknown>) => {
      const drupal = createDrupal(loadDump(join((await run({}, true, config)).folder, 'dump')))
      return filters.map((path) => ((drupal.handle('GET', path).body as Document).data as Resource[]).map(({ id }) => id))
    }
    expect(await ask({})).toEqual(filters.map(() => ['a']))
    expect(await ask({ skipTypes })).toEqual(filters.map(() => []))
  })

  it.each(readers)('is left out of a recording of %s, and one that sorts by it too', async (_, visitor) => {
    const { answered, out } = await run(answers([...filters, '/jsonapi/node/page?sort=field_note.title'], ['a']), visitor, { skipTypes })
    expect(answered).toEqual({})
    expect(out).toContain(`  5: ${DROPPED}`)
  })

  it('stays where the type is not skipped, or where the path names another type', async () => {
    const requests = answers(filters, ['a'])
    expect((await run(requests, true)).answered).toEqual(requests)
    const other = answers(['/jsonapi/node/page?filter[field_note.entity:other.title]=Note'], [])
    expect((await run(other, true, { skipTypes })).answered).toEqual(other)
  })
})

describe('what is learned of a field', () => {
  it('has no value of a relationship for a resource that Drupal names and nobody reads', async () => {
    const requests = [...shapes('field_lone', 'open', 11), ...shapes('field_lone', 'shut', 12)]
    const more = Object.fromEntries(requests.map((path) => [path, { body: { data: [], meta: omitted('/jsonapi/node/page/unread') } }]))
    const { resources, out } = await recordSiteOf({ types, more, omits: { [PAGE]: ['unread'] } }, { languages: { en: '' }, sanitize: { types: { [PAGE]: 'keep' } } }, { requests })
    expect(resources(PAGE)!.at(-1)).toEqual({ type: PAGE, id: 'unread' })
    expect(out.join()).not.toContain('learned')
  })
})
