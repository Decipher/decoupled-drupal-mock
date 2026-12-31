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
