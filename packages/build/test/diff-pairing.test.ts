/** How `diff` pairs the resources of two installs of a site, which gave each entity a UUID of its own. */

import { describe, expect, it } from 'vitest'
import type { Findings } from '../src/compare/findings'
import { finished, runOn } from './finished'
import type { Files } from './finished'

const uuid = (install: number, name: number): string => `${String(install).repeat(8)}-0000-4000-8000-${String(name).padStart(12, '0')}`
const resource = (type: string, install: number, name: number, attributes: Files) => ({ type, id: uuid(install, name), attributes })
type Item = ReturnType<typeof resource>

const snapshot = (resources: Item[], language = 'en'): Files => Object.fromEntries([...new Set(resources.map(({ type }) => type))].map((type) => [`resources/${language}/${type}.json.gz`, resources.filter((one) => one.type === type)]))
const findingsOf = async (from: Files, to: Files) => JSON.parse((await runOn('diff', finished(from), finished(to), '--format', 'json')).text) as Findings
/** What came, went and changed among the resources, by type and language. */
const changesOf = async (from: Files, to: Files) => (await findingsOf(from, to)).content!.resources.map(({ added, removed, changed }) => [added.count, removed.count, changed.count])

describe('the internal id of an entity type', () => {
  it.each<[string, string, unknown, Files]>([
    ['of a profile, beside its revision', 'drupal_internal__profile_id', 1, { drupal_internal__revision_id: 1 }],
    ['of a comment', 'drupal_internal__cid', 7, {}],
    ['of a crop, beside a revision under the name of a vocabulary', 'drupal_internal__cid', 7, { drupal_internal__vid: 7 }],
    ['of configuration that names its key itself', 'drupal_internal__machineName', 'a_card', { dependencies: [] }],
  ])('pairs it: %s', async (_, key, id, more) => {
    // The new install counted another revision and made the entities in another order.
    const site = (install: number, revision: number) => snapshot([resource('thing--thing', install, 1, { [key]: id, ...Object.fromEntries(Object.entries(more).map(([name, value]) => [name, typeof value === 'number' ? value + revision : value])) })])
    expect(await changesOf(site(1, 0), site(2, 5))).toEqual([])
  })

  it('does not pair by a revision, where the snapshot has no id', async () => {
    const site = (install: number, key: string) => snapshot([resource('thing--thing', install, 1, { [key]: 1 })])
    expect(await changesOf(site(1, 'drupal_internal__revision_id'), site(2, 'drupal_internal__revision_id'))).toEqual([[1, 1, 0]])
    expect(await changesOf(site(1, 'drupal_internal__vid'), site(2, 'drupal_internal__vid'))).toEqual([[1, 1, 0]])
  })

  it('does not choose between two that could each be the id', async () => {
    const site = (install: number) => snapshot([resource('thing--thing', install, 1, { drupal_internal__one: 1, drupal_internal__two: 1 })])
    expect(await changesOf(site(1), site(2))).toEqual([[1, 1, 0]])
  })

  it('goes by the UUID where several have one id', async () => {
    const site = (install: number, note: string) => snapshot([resource('thing--thing', install, 1, { drupal_internal__profile_id: 0, note }), resource('thing--thing', install, 2, { drupal_internal__profile_id: 0, note: 'Same' })])
    expect(await changesOf(site(1, 'Old'), site(1, 'New'))).toEqual([[0, 0, 1]])
    expect(await changesOf(site(1, 'Old'), site(2, 'Old'))).toEqual([[2, 2, 0]])
  })
})

describe('configuration without an id or a machine name', () => {
  const folder = (install: number, name: number, attributes: Files) => resource('folder--folder', install, name, { drupal_internal__uuid: uuid(install, name), dependencies: [], ...attributes })

  it.each(['label', 'name', 'title'])('is paired by its %s, and its UUID is no change anywhere', async (key) => {
    const site = (install: number) => ({
      ...snapshot([folder(install, 1, { [key]: 'Cards' }), folder(install, 2, { [key]: 'Forms' })]),
      ...snapshot([resource('note--note', install, 3, { drupal_internal__id: 1, body: uuid(install, 1) })]),
      'access/en.json.gz': { 'folder--folder': { visible: [uuid(install, 1)] } },
    })
    const { shape, content } = await findingsOf(site(1), site(2))
    expect(shape.changed).toBe(false)
    expect(content).toMatchObject({ resources: [], access: { visitor: {} } })
  })

  it('shows what else changed of it', async () => {
    const { content } = await findingsOf(snapshot([folder(1, 1, { name: 'Cards', weight: 1 })]), snapshot([folder(2, 1, { name: 'Cards', weight: 2 })]))
    expect(content!.resources).toMatchObject([{ added: { count: 0 }, removed: { count: 0 }, changed: { count: 1 }, fields: { weight: 1 } }])
  })

  it.each<[string, Item[], Item[], number[]]>([
    ['the old snapshot has the label twice', [folder(1, 1, { name: 'Cards' }), folder(1, 2, { name: 'Cards' })], [folder(2, 1, { name: 'Cards' })], [1, 2, 0]],
    ['the new snapshot has the label twice', [folder(1, 1, { name: 'Cards' })], [folder(2, 1, { name: 'Cards' }), folder(2, 2, { name: 'Cards' })], [2, 1, 0]],
    ['the label is another', [folder(1, 1, { name: 'Cards' })], [folder(2, 1, { name: 'Forms' })], [1, 1, 0]],
    ['there is no label', [folder(1, 1, {})], [folder(2, 1, {})], [1, 1, 0]],
    ['another one of the type has the label and a machine name', [folder(1, 1, { name: 'Cards' }), folder(1, 2, { name: 'Cards', drupal_internal__id: 'cards' })], [folder(2, 1, { name: 'Cards' }), folder(2, 2, { name: 'Cards', drupal_internal__id: 'cards' })], [1, 1, 0]],
    ['both have a machine name and it differs', [folder(1, 1, { name: 'Cards', drupal_internal__id: 'cards' })], [folder(2, 1, { name: 'Cards', drupal_internal__id: 'other' })], [1, 1, 0]],
    ['it is content', [resource('note--note', 1, 1, { title: 'A title' })], [resource('note--note', 2, 1, { title: 'A title' })], [1, 1, 0]],
  ])('is not paired where %s', async (_, from, to, expected) => {
    expect(await changesOf(snapshot(from), snapshot(to))).toEqual([expected])
  })

  it('is not paired by its label where a reference names each and they differ', async () => {
    const site = (install: number, name: string) => ({
      ...snapshot([folder(install, 1, { name: 'Cards' })]),
      'resources/en/note--note.json.gz': [{ ...resource('note--note', install, 3, { drupal_internal__id: 1 }), relationships: { folder: { data: { type: 'folder--folder', id: uuid(install, 1), meta: { drupal_internal__target_id: name } } } } }],
    })
    expect(await changesOf(site(1, 'cards'), site(2, 'other'))).toEqual([[1, 1, 0], [0, 0, 1]])
  })

  it('is matched by its UUID first', async () => {
    const [cards, forms] = [folder(1, 1, { name: 'Cards' }), folder(1, 2, { name: 'Forms' })]
    const swapped = [folder(1, 1, { name: 'Forms' }), folder(1, 2, { name: 'Cards' })]
    expect(await changesOf(snapshot([cards, forms]), snapshot(swapped))).toEqual([[0, 0, 2]])
    expect(await changesOf(snapshot([cards]), snapshot([folder(1, 1, { name: 'Forms' }), folder(2, 2, { name: 'Cards' })]))).toEqual([[1, 0, 1]])
  })

  it('is not paired where its labels in two languages lead to two resources', async () => {
    const site = (install: number, es: [string, string]) => ({
      ...snapshot([folder(install, 1, { name: 'Cards' }), folder(install, 2, { name: 'Forms' })]),
      ...snapshot([folder(install, 1, { name: es[0] }), folder(install, 2, { name: es[1] })], 'es'),
    })
    expect(await changesOf(site(1, ['Uno', 'Dos']), site(2, ['Uno', 'Dos']))).toEqual([])
    expect(await changesOf(site(1, ['Uno', 'Dos']), site(2, ['Dos', 'Uno']))).toEqual([[2, 2, 0], [2, 2, 0]])
  })
})
