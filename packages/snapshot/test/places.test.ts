/** Where a list has what the administrator is refused. */

import { describe, expect, it } from 'vitest'
import { isByName, namesOf, placeByList, placeByName } from '../src/record/places'
import type { Places } from '../src/record/places'

/** Ids that are their own names, on the pages they are given in. A `-` starts the ones that have a page and no place. */
const places = (...pages: string[]): Places => {
  const lists = pages.map((page) => page.split(' '))
  const ids = lists.flat().map((id) => id.replace('-', ''))
  return {
    order: lists.flat().filter((id) => !id.startsWith('-')),
    pageOf: new Map(lists.flatMap((list, page) => list.map((id) => [id.replace('-', ''), page] as const))),
    names: new Map(ids.map((id) => [id, id])),
    guessed: new Set(),
  }
}

describe('the place of what the administrator is refused', () => {
  it('is between those that its reader got it between', () => {
    const at = places('a b c -d')
    placeByList(at, ['a', 'd', 'gone', 'b', 'c'], new Set(['d']))
    expect(at.order).toEqual(['a', 'd', 'b', 'c'])
    expect(at.guessed).toEqual(new Set())
  })

  it('is on its page where its reader got more than one page between', () => {
    const at = places('a m', 'n -b', 'o z')
    placeByList(at, ['a', 'b', 'z'], new Set(['b']))
    expect(at.order).toEqual(['a', 'm', 'b', 'n', 'o', 'z'])
  })

  it('is where its reader got it, whatever page the administrator was told of', () => {
    const at = places('a b', 'c -d')
    placeByList(at, ['a', 'd', 'b'], new Set(['d']))
    expect(at.order).toEqual(['a', 'd', 'b', 'c'])
  })

  it('is that of its name on its page where nobody got it, and is noted as a guess', () => {
    const at = places('x -b y', 'a c -d')
    placeByName(at, ['d', 'b'])
    expect(at.order).toEqual(['b', 'x', 'y', 'a', 'c', 'd'])
    expect([...at.guessed].sort()).toEqual(['b', 'd'])
  })

  it('is the end of the list for one without a name or a page', () => {
    const at = places('a b')
    placeByName(at, ['one', 'two'])
    expect(at.order).toEqual(['a', 'b', 'one', 'two'])
  })
})

it('tells a list in the order of names from any other', () => {
  const names = new Map([['1', 'a'], ['2', 'b'], ['3', 'c']])
  expect([['1', '2', '3'], ['1', '3', '2'], ['1', 'bare', '2'], ['bare']].map((ids) => isByName(ids, names))).toEqual([true, false, false, false])
})

it('takes the name that drush gives under the key that Drupal has for the type', () => {
  const format = (id: string, attributes: Record<string, unknown>) => ({ type: 'filter_format--filter_format', id, attributes })
  const all = [format('1', { drupal_internal__format: 'basic' }), format('2', { format: 'plain', name: 'Plain' }), format('3', { name: 'No name' }), { type: 'filter_format--filter_format', id: '4' }]
  expect([...namesOf(all)]).toEqual([['1', 'basic'], ['2', 'plain']])
  // Without one to tell the key there is none to take.
  expect([...namesOf(all.slice(1))]).toEqual([])
})
