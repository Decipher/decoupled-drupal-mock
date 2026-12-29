/** What `diff` says of references between two installs of a site, and of the types that a snapshot leaves out. */

import { describe, expect, it } from 'vitest'
import type { Findings } from '../src/compare/findings'
import { finished, runOn } from './finished'
import type { Files } from './finished'

const ARTICLES = 'resources/en/node--article.json.gz'
const NOTES = 'resources/en/node--note.json.gz'
const uuid = (install: number, name: number): string => `${String(install).repeat(8)}-0000-4000-8000-${String(name).padStart(12, '0')}`
const target = (type: string, id: string, internal?: unknown, meta: Files = {}) => ({ type, id, meta: { ...(internal === undefined ? {} : { drupal_internal__target_id: internal }), ...meta } })

/** A resource as an install has it. Its links have its UUID and its revision. */
const resource = (type: string, install: number, id: number, revision: number, references: Record<string, unknown>, attributes: Files = {}) => {
  const path = `https://drupal.invalid/jsonapi/${type.replace('--', '/')}/${uuid(install, id)}`
  return {
    type,
    id: uuid(install, id),
    attributes: { drupal_internal__nid: id, drupal_internal__vid: revision, title: 'A title', ...attributes },
    relationships: Object.fromEntries(Object.entries(references).map(([field, data]) => [field, { data, links: { self: { href: `${path}/relationships/${field}?resourceVersion=id%3A${revision}` } } }])),
  }
}
const article = (install: number, revision: number, references: Record<string, unknown>, attributes?: Files) => resource('node--article', install, 1, revision, references, attributes)

const resourcesOf = async (from: Files, to: Files) => (JSON.parse((await runOn('diff', finished(from), finished(to), '--format', 'json')).text) as Findings).content!.resources
const changesOf = async (from: unknown[], to: unknown[]) => (await resourcesOf({ [ARTICLES]: from }, { [ARTICLES]: to })).map(({ fields }) => fields)

describe('a reference of two installs', () => {
  const references = (install: number) => ({
    node_type: target('node_type--node_type', uuid(install, 11), 'article'),
    uid: target('user--user', uuid(install, 12), 3),
    field_tags: [target('taxonomy_term--tags', uuid(install, 13), 5), target('taxonomy_term--tags', uuid(install, 14), 6)],
    field_parts: [target('paragraph--text', uuid(install, 15), 7, { target_revision_id: install * 10 })],
  })

  it('is no change where it leads to the same thing, whatever the revisions are', async () => {
    expect(await changesOf([article(1, 4, references(1))], [article(2, 9, references(2))])).toEqual([])
  })

  it('is no change where the UUIDs are the same and the internal ids are not', async () => {
    expect(await changesOf([article(1, 4, { uid: target('user--user', uuid(1, 12), 3) })], [article(1, 4, { uid: target('user--user', uuid(1, 12), 8) })])).toEqual([])
  })

  it.each<[string, unknown, unknown]>([
    ['leads to another thing', target('user--user', uuid(1, 12), 3), target('user--user', uuid(2, 13), 4)],
    ['leads to another type', target('media--image', uuid(1, 12), 3), target('media--video', uuid(1, 12), 3)],
    ['leads to nothing now', target('user--user', uuid(1, 12), 3), null],
    ['has another text beside it', target('file--file', uuid(1, 12), 3, { alt: 'A tree' }), target('file--file', uuid(2, 12), 3, { alt: 'A plant' })],
    ['has its items in another order', [target('user--user', uuid(1, 12), 3), target('user--user', uuid(1, 13), 4)], [target('user--user', uuid(2, 13), 4), target('user--user', uuid(2, 12), 3)]],
    ['has more items', [target('user--user', uuid(1, 12), 3)], [target('user--user', uuid(2, 12), 3), target('user--user', uuid(2, 13), 4)]],
    ['has no internal id and another UUID', target('user--user', uuid(1, 12)), target('user--user', uuid(2, 12))],
  ])('is a change where it %s', async (_, from, to) => {
    expect(await changesOf([article(1, 4, { field_one: from })], [article(2, 4, { field_one: to })])).toEqual([{ field_one: 1 }])
  })

  it('goes by the UUID where one internal id is on several targets', async () => {
    const hidden = (install: number, ...ids: number[]) => article(install, 4, { field_one: ids.map((id) => target('user--user', uuid(1, id), 0)) })
    expect(await changesOf([hidden(1, 12, 13)], [hidden(1, 12, 14)])).toEqual([{ field_one: 1 }])
  })

  it('is no change where resources of two types have one UUID', async () => {
    const both = (install: number): Files => ({
      [ARTICLES]: [article(install, 4, { field_note: target('node--note', uuid(install, 1), 1) }, { body: uuid(install, 1) })],
      [NOTES]: [resource('node--note', install, 1, 4, {}, { body: uuid(install, 1) })],
    })
    expect(await resourcesOf(both(1), both(2))).toEqual([])
  })
})

describe('a new type that the snapshot leaves out', () => {
  const index = (...types: string[]) => ({ 'index/en.json': { links: Object.fromEntries(types.map((type) => [type, { href: `https://drupal.invalid/jsonapi/${type.replace('--', '/')}` }])) } })
  const made = (types: Record<string, string>) => ({ snapshot: { access: 'visitor', files: 'none', limits: {}, sanitize: { sanitized: true, policy: 'a', types } } })
  const old = () => finished(index('node--article', 'node--old'), made({ 'node--article': 'seen', 'node--old': 'drop' }))
  const now = () => finished(index('node--article', 'node--note', 'node--order'), made({ 'node--article': 'seen', 'node--note': 'seen', 'node--order': 'drop' }))

  it('is named as one', async () => {
    const { text } = await runOn('diff', old(), now(), '--shape')
    expect(text).toContain('- en: added `node--note`, `node--order`\n- en: removed `node--old`\n- en: in the index alone, as the snapshot leaves them out: `node--old`, `node--order`')
  })

  it('is in the JSON too, and nothing is where the snapshot does not say it', async () => {
    const typesOf = async (from: string, to: string) => (JSON.parse((await runOn('diff', from, to, '--format', 'json')).text) as Findings).shape.types
    expect(await typesOf(old(), now())).toMatchObject({ en: { leftOut: ['node--old', 'node--order'] } })
    expect(await typesOf(finished(index('node--article')), finished(index('node--article', 'node--order')))).toEqual({ en: { added: ['node--order'], removed: [], moved: [], leftOut: [] } })
  })
})
