/** The order a recording keeps of configuration, which Drupal can list otherwise from one read to the next. */

import { afterEach, describe, expect, it } from 'vitest'
import { recordSiteOf, row } from './sanitize-site'
import type { Row, Site } from './sanitize-site'
import type { Answer } from './serve'
import { closeServers } from './serve'

afterEach(closeServers)

const TYPE = 'menu--menu'
const PATH = '/jsonapi/menu/menu'
const MAIN = `${PATH}?page%5Blimit%5D=50`
const OFFSET = `${PATH}?page%5Boffset%5D=0`
const drupal = { core: '11.5.1', profile: 'minimal', modules: {} }
const menu = (id: string): Row => row(TYPE, id, { drupal_internal__id: id, dependencies: {} })
/** Whole answers with some menus in an order. */
const listed = (ids: Iterable<string>, next?: string): Answer => ({ body: { data: [...ids].map((id) => menu(id).resource), ...(next ? { links: { next: { href: next } } } : {}) } })
/** The first page of a read of its own, by how many it asks for. */
const read = (limit: number, offset = 0): string => `${PATH}?page%5Boffset%5D=${offset}&page%5Blimit%5D=${limit}`

const run = async (more: Record<string, Answer>, { types = { [TYPE]: [...'abc'].map(menu) }, visitor = true, ...config }: Partial<Site> & { visitor?: boolean, politeness?: object } = {}) => {
  const recording = await recordSiteOf({ types, config: [TYPE], more }, { languages: { en: '' }, drupal, ...config }, { visitor })
  expect(recording.code, recording.out.join('\n')).toBe(0)
  return { ...recording, ids: recording.resources(TYPE)!.map(({ id }) => id).join(''), lists: recording.lines().filter((line) => /page%5B/.test(line)).map((line) => line.slice(4)) }
}

describe('the order of configuration', () => {
  it('is kept without another request where the next read has the same', async () => {
    const { ids, lists } = await run({})
    expect(ids).toBe('abc')
    expect(lists).toEqual([MAIN, OFFSET])
  })

  it('is the later one where the next two reads agree on it', async () => {
    const { ids, lists, out } = await run({ [MAIN]: listed('cab') })
    expect(ids).toBe('abc')
    expect(lists).toEqual([MAIN, OFFSET, read(49)])
    expect(out).toContain(`  ${TYPE}: Drupal gave it in another order when it was read again, and the later one is kept`)
  })

  it('is the first one where only the read in between had another', async () => {
    expect((await run({ [OFFSET]: listed('cab') })).ids).toBe('abc')
  })

  it('is the last of four reads where it goes on changing, and the run says so', async () => {
    const { ids, lists, out } = await run({ [MAIN]: listed('cab'), [OFFSET]: listed('bca'), [read(49)]: listed('acb'), [read(48)]: listed('cba') })
    expect(ids).toBe('cba')
    expect(lists).toEqual([MAIN, OFFSET, read(49), read(48)])
    expect(out).toContain(`  ${TYPE}: Drupal gives it in another order at each read, so a page of the mock can differ from the site's`)
    // It settled on the third read.
    expect((await run({ [MAIN]: listed('cab'), [OFFSET]: listed('bca'), [read(49)]: listed('acb'), [read(48)]: listed('acb') })).out).toContain(`  ${TYPE}: Drupal gave it in another order when it was read again, and the later one is kept`)
  })

  it('is read again to the last page', async () => {
    const all = Array.from({ length: 60 }, (_, index) => `m${index}`)
    const turned = [...all].reverse()
    const { resources, lists } = await run({
      [MAIN]: listed(turned.slice(0, 50), read(50, 50)), [read(50, 50)]: listed(turned.slice(50)), [OFFSET]: listed(all.slice(0, 50), read(50, 50)),
      [read(49)]: listed(all.slice(0, 49), read(49, 49)), [read(49, 49)]: listed(all.slice(49)),
    }, { types: { [TYPE]: all.map(menu) } })
    expect(resources(TYPE)!.map(({ id }) => id)).toEqual(all)
    expect(lists).toEqual([MAIN, read(50, 50), OFFSET, read(49), read(49, 49)])
  })

  it('is looked at by a client that asks once too, as each read has a URL of its own', async () => {
    expect((await run({ [MAIN]: listed('cab') }, { politeness: { askOnce: true } })).ids).toBe('abc')
  })

  it('has what Drupal omits after it, where it is', async () => {
    const recording = await recordSiteOf({ types: { [TYPE]: [...'abc'].map(menu) }, config: [TYPE], omits: { [TYPE]: ['shut'] }, more: { [OFFSET]: listed('cab'), [read(49)]: listed('cab') } }, { languages: { en: '' }, drupal }, { visitor: true })
    expect(recording.resources(TYPE)!.map(({ id }) => id)).toEqual(['c', 'a', 'b', 'shut'])
  })
})

describe('the order of configuration as an administrator reads it', () => {
  const hidden = { types: { [TYPE]: [menu('a'), menu('b'), { ...menu('c'), visitor: 'none' as const }] }, visitor: false }
  const keep = { sanitize: { types: { [TYPE]: 'keep' } } }

  it('takes one more request where a visitor does not see all of it', async () => {
    expect((await run({}, { visitor: false })).lists).toEqual([MAIN, MAIN, OFFSET])
    const { ids, seen, lists } = await run({}, { ...hidden, ...keep })
    expect(ids).toBe('abc')
    expect(lists).toEqual([MAIN, MAIN, OFFSET, read(49)])
    expect(seen.find(({ url }) => url === read(49))!.headers.authorization).toBe('Bearer given')
  })

  it('is the later one where the next two reads agree on it', async () => {
    const { ids, lists } = await run({ [read(49)]: listed('cba'), [read(48)]: listed('cba') }, { ...hidden, ...keep })
    expect(ids).toBe('cba')
    expect(lists).toEqual([MAIN, MAIN, OFFSET, read(49), read(48)])
  })
})

describe('an order that is not looked at again', () => {
  it('is that of content with a field called `dependencies`', async () => {
    // Drupal refuses the filter that only configuration takes.
    const recording = await recordSiteOf({ types: { [TYPE]: [...'abc'].map(menu) }, more: { [OFFSET]: listed('cab') } }, { languages: { en: '' }, drupal }, { visitor: true })
    expect(recording.resources(TYPE)!.map(({ id }) => id).join('')).toBe('abc')
    expect(recording.lines().filter((line) => line.includes('limit%5D=49'))).toEqual([])
  })

  it('is that of content, of a list of one and of a list that refuses an offset', async () => {
    const content = await run({ '/jsonapi/node/page?page%5Boffset%5D=0': { body: { data: [] } } }, { types: { [TYPE]: [menu('a')], 'node--page': [row('node--page', 'a'), row('node--page', 'b')] } })
    expect(content.lists.filter((path) => path.includes('limit%5D=4'))).toEqual([])
    const refused = await run({ [OFFSET]: { status: 500, body: { errors: [{ detail: 'array_slice()' }] } } })
    expect(refused.lists.at(-1)).toBe(OFFSET)
  })

  it.each<[string, Answer]>([
    ['fails', { status: 500, body: {} }],
    ['has other resources', listed('abd')],
    ['does not come in time', { hangs: 'before' }],
  ])('is one whose next read %s, which is said', async (_, answer) => {
    const { ids, out } = await run({ [OFFSET]: listed('cab'), [read(49)]: answer }, { politeness: { timeoutMs: 300 } })
    expect(ids).toBe('abc')
    expect(out).toContain(`  ${TYPE}: Drupal gave it in another order, and it could not be read again, so the first one is kept`)
  })
})
