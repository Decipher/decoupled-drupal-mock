/** What `diff` says of a key that the references of a field gained or lost in their meta. */

import { describe, expect, it } from 'vitest'
import type { Findings } from '../src/compare/findings'
import { finished, runOn } from './finished'
import type { Files } from './finished'

const uuid = (name: number): string => `11111111-0000-4000-8000-${String(name).padStart(12, '0')}`
const target = (id: number, meta: Files = {}) => ({ type: 'user--user', id: uuid(id), meta: { drupal_internal__target_id: id, ...meta } })
const VIRTUAL = { type: 'taxonomy_term--tags', id: 'virtual', meta: { links: { help: { href: 'https://drupal.invalid/help', meta: {} } } } }
const resource = (type: string, id: number, references: Record<string, unknown>) => ({ type, id: uuid(id), attributes: { drupal_internal__id: id, title: `Title ${id}` }, relationships: Object.fromEntries(Object.entries(references).map(([field, data]) => [field, { data }])) })
type Item = ReturnType<typeof resource>

/** A snapshot of some resources, each in the file of its type. */
const snapshot = (resources: Item[], language = 'en'): Files => Object.fromEntries([...new Set(resources.map(({ type }) => type))].map((type) => [`resources/${language}/${type}.json.gz`, resources.filter((one) => one.type === type)]))
const found = async (from: Files, to: Files, recordings: [Files, Files] = [{}, {}]) => JSON.parse((await runOn('diff', finished(from, {}, recordings[0]), finished(to, {}, recordings[1]), '--format', 'json')).text) as Findings
const NEW = { target_uuid: null }

describe('a key in the meta of references', () => {
  const site = (meta: Files) => snapshot([
    resource('node--article', 1, { uid: target(1, meta), field_people: [target(2, meta), target(3, meta)] }),
    resource('node--article', 2, { uid: target(1, meta), field_people: [] }),
    resource('node--note', 3, { uid: target(1, meta) }),
  ])

  it('is a change of the shape that is said once, where every reference of the fields gained or lost it', async () => {
    const where = { 'node--article': ['field_people', 'uid'], 'node--note': ['uid'] }
    expect(await found(site({}), site(NEW))).toMatchObject({ shape: { changed: true, references: [{ key: 'target_uuid', change: 'gained', everywhere: true, fields: where }] }, content: { resources: [] } })
    expect(await found(site(NEW), site({}))).toMatchObject({ shape: { changed: true, references: [{ key: 'target_uuid', change: 'lost', everywhere: true, fields: where }] }, content: { resources: [] } })
  })

  it('is printed with its fields, and fails --exit-code', async () => {
    const { code, text } = await runOn('diff', finished(site({})), finished(site(NEW)), '--exit-code')
    expect(code).toBe(1)
    expect(text).toContain('### References\n\n- References gained `target_uuid` in their meta: `node--article` (`field_people`, `uid`), `node--note` (`uid`)')
    expect(text).toContain('## Content\n\nNo change.')
  })

  it('is printed without the fields where they are many and all of them have it', async () => {
    const many = (meta: Files) => [resource('node--article', 1, Object.fromEntries('abcdefghi'.split('').map((name) => [`field_${name}`, target(1, meta)])))]
    const other = resource('node--note', 3, { uid: target(1) })
    const textOf = async (...more: Item[]) => (await runOn('diff', finished(snapshot([...many({}), ...more])), finished(snapshot([...many(NEW), ...more])))).text
    expect(await textOf()).toContain('- References gained `target_uuid` in their meta: every field that both snapshots have references in\n')
    expect(await textOf(other)).toContain('- References gained `target_uuid` in their meta: `node--article` (`field_a`, `field_b`, `field_c`, `field_d`, `field_e`, `field_f`, `field_g`, `field_h`, `field_i`)\n')
  })

  it.each([
    ['only some references of a field gained', [target(1), target(2)], [target(1, NEW), target(2)]],
    ['has another value where both sides have it', [target(1, { alt: 'A tree' })], [target(1, { alt: 'A plant' })]],
    ['some of the references had before', [target(1, NEW), target(2)], [target(1, NEW), target(2, NEW)]],
    ['says that a target is there twice', [target(1)], [target(1, { arity: 0 }), target(1, { arity: 1 })]],
  ])('is a change of the content where it %s', async (_, from, to) => {
    const { shape, content } = await found(snapshot([resource('node--article', 1, { field_one: from })]), snapshot([resource('node--article', 1, { field_one: to })]))
    expect(shape).toMatchObject({ changed: false, references: [] })
    expect(content!.resources).toMatchObject([{ fields: { field_one: 1 } }])
  })

  it('does not hide another change of the same reference', async () => {
    const { shape, content } = await found(snapshot([resource('node--article', 1, { uid: target(1, { alt: 'A tree' }) })]), snapshot([resource('node--article', 1, { uid: target(1, { alt: 'A plant', ...NEW }) })]))
    expect(shape.references).toMatchObject([{ key: 'target_uuid' }])
    expect(content!.resources).toMatchObject([{ fields: { uid: 1 } }])
  })

  it('goes by the references of every language', async () => {
    const both = (en: Files, es: Files) => ({ ...snapshot([resource('node--article', 1, { uid: target(1, en) })]), ...snapshot([resource('node--article', 1, { uid: target(1, es) })], 'es') })
    const { shape, content } = await found(both({}, {}), both(NEW, {}))
    expect(shape.references).toEqual([])
    expect(content!.resources).toMatchObject([{ language: 'en', fields: { uid: 1 } }])
  })

  it('goes by the references that lead to something', async () => {
    const term = (meta: Files) => snapshot([resource('taxonomy_term--tags', 1, { parent: [VIRTUAL] }), resource('taxonomy_term--tags', 2, { parent: [target(1, meta)] })])
    expect(await found(term({}), term(NEW))).toMatchObject({ shape: { references: [{ key: 'target_uuid', fields: { 'taxonomy_term--tags': ['parent'] } }] }, content: { resources: [] } })
  })

  it('is no change of a recorded answer, unless something else of the answer is', async () => {
    const reads = (meta: Files, title: string) => ({ 'reads.json.gz': [1, 2].map((id) => ({ request: `/jsonapi/node/article/${id}`, status: 200, body: { data: { ...resource('node--article', 1, { uid: target(1, meta), field_people: [target(2, meta)], field_none: null }), attributes: { title: id === 1 ? 'A title' : title } } } })) })
    const { content } = await found(site({}), site(NEW), [reads({}, 'Old'), reads(NEW, 'New')])
    expect(content!.requests.bodies).toEqual(['GET /jsonapi/node/article/2'])
  })
})
