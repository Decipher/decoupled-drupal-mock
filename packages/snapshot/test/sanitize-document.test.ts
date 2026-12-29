import type { Access } from 'decoupled-drupal-mock'
import { describe, expect, it } from 'vitest'
import { cleanBody, eachResource, isAboutDropped } from '../src/sanitize/document'
import type { Cleaning } from '../src/sanitize/document'
import { pruneAccess } from '../src/sanitize/drops'

const isDropped: Cleaning['isDropped'] = ({ type, id }) => type === 'gone--gone' || id === 'gone'
const resource = (type: string, id: string, more: Record<string, unknown> = {}) => ({ type, id, attributes: { title: id }, ...more })
/** Cleans a body, and counts what was taken out of it. */
const clean = (body: unknown, change: Cleaning['change'] = (item) => item) => {
  const taken: string[] = []
  return { body: cleanBody(body, { isDropped, dropped: (what) => { taken.push(what) }, change }), taken }
}

describe('the resources of a body', () => {
  const deep = { list: [null, 'text', { type: 'a--a', id: '1', attributes: { nested: { type: 'b--b', id: '2', links: {} } } }, { type: 'c--c', id: '3' }, { type: 'd--d', attributes: {} }] }

  it('are found at any depth, and an identifier is not one', () => {
    const found: string[] = []
    eachResource(deep, ({ type }) => { found.push(type) })
    expect(found).toEqual(['a--a', 'b--b'])
  })

  it('are changed in a copy', () => {
    const before = structuredClone(deep)
    const { body } = clean(deep, (item) => ({ ...item, meta: { seen: true } }))
    expect((body as typeof deep).list[2]).toEqual({ type: 'a--a', id: '1', attributes: { nested: { type: 'b--b', id: '2', links: {}, meta: { seen: true } } }, meta: { seen: true } })
    expect(deep).toEqual(before)
  })
})

describe('a dropped resource', () => {
  it('leaves each list with its reference, and the count beside the list goes down', () => {
    const page = resource('node--page', 'a', { relationships: {
      parent: { data: { type: 'node--page', id: 'gone' }, links: { self: { href: '/x' } } },
      tags: { data: [{ type: 'gone--gone', id: '1' }, { type: 'tag--tag', id: '2' }] },
    } })
    const { body, taken } = clean({ data: [page, resource('node--page', 'gone')], included: [resource('gone--gone', '1')], meta: { count: 9, other: 1 } })
    expect(body).toEqual({
      data: [{ ...page, relationships: { parent: { data: null, links: { self: { href: '/x' } } }, tags: { data: [{ type: 'tag--tag', id: '2' }] } } }],
      included: [],
      meta: { count: 8, other: 1 },
    })
    expect(taken.sort()).toEqual(['reference', 'reference', 'resource', 'resource'])
  })

  it('leaves nothing where it stood alone', () => {
    expect(clean({ cart: { item: resource('gone--gone', '1') }, data: { type: 'gone--gone', id: '1' }, meta: { count: 1 } }).body).toEqual({ cart: { item: null }, data: null, meta: { count: 1 } })
  })

  it('leaves a list without a count as it is', () => {
    expect(clean({ data: [{ type: 'gone--gone', id: '1' }], meta: {} }).body).toEqual({ data: [], meta: {} })
  })

  it.each([
    ['its own document', { data: resource('node--page', 'gone') }, true],
    ['its path\'s router answer', { entity: { uuid: 'gone' }, jsonapi: { resourceName: 'node--page' } }, true],
    ['another\'s router answer', { entity: { uuid: 'a' }, jsonapi: { resourceName: 'node--page' } }, false],
    // The relationship is still there, and it is empty.
    ['a relationship to it', { data: { type: 'node--page', id: 'gone' } }, false],
    ['a list with it', { data: [resource('node--page', 'gone')] }, false],
    ['text', 'text', false],
  ])('is all an answer is about: %s', (_, body, expected) => {
    expect(isAboutDropped(body, isDropped)).toBe(expected)
  })
})

describe('the record of what a visitor reads', () => {
  const prune = (entry: Access): Record<string, Access> => pruneAccess({ 'node--page': entry }, (type, id) => type === 'gone--gone' || id === 'gone')

  it('names no dropped resource', () => {
    expect(prune({ visible: ['a', 'gone'], phantom: ['gone'], omitted: ['b', 'gone'], withheld: { a: ['x'], gone: ['x'] }, hidden: ['x'], refusals: { one: ['gone'], two: ['b', 'gone'], every: [] } }))
      .toEqual({ 'node--page': { visible: ['a'], phantom: [], omitted: ['b'], withheld: { a: ['x'] }, hidden: ['x'], refusals: { two: ['b'], every: [] } } })
    expect(prune({ unfilterable: true })).toEqual({ 'node--page': { unfilterable: true } })
  })

  it('says of a dropped type only that it may not be listed', () => {
    expect(pruneAccess({ 'gone--gone': { forbidden: true, hidden: ['x'] }, 'gone--also': { visible: ['1'] } }, (type) => type.startsWith('gone'))).toEqual({ 'gone--gone': { forbidden: true } })
  })
})
