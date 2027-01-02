/**
 * Where a recording finds the places of resources that the reader may not see, against a small Drupal that cuts a list
 * into pages first and then leaves those out without naming them, as Drupal does with `jsonapi.debug` off.
 */

import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadDump } from 'decoupled-drupal-mock/node'
import { afterEach, describe, expect, it } from 'vitest'
import { crawl } from '../src/crawl'
import type { ListedAccess } from '../src/record/gaps'
import { recordSiteOf, row } from './sanitize-site'
import type { Row, Site } from './sanitize-site'
import { closeServers, serve } from './serve'

afterEach(closeServers)

const TYPE = 'node--page'
const drupal = { core: '11.5.1', profile: 'minimal', modules: {} }
/** A list by a letter for each place: `o` for a resource that is read, `x` for one that is not. */
const rowsOf = (pattern: string, type = TYPE): Row[] => [...pattern].map((letter, index) => ({ ...row(type, `r${index}`, { title: 'a' }), ...(letter === 'x' ? { visitor: 'none' as const } : {}) }))
const siteOf = (pattern: string, more: Partial<Site> = {}): Site => ({ types: { [TYPE]: rowsOf(pattern) }, pages: [TYPE], ...more })
/** What the gaps of a list should be, straight from its letters. */
const gapsIn = (pattern: string): Record<string, number> => {
  const gaps: Record<string, number> = {}
  let last = ''
  for (const [index, letter] of [...pattern].entries()) if (letter === 'o') last = `r${index}`; else gaps[last] = (gaps[last] ?? 0) + 1
  return gaps
}
const run = async (site: Site, config: Record<string, unknown> = {}, options: Parameters<typeof recordSiteOf>[2] = {}) => {
  const recording = await recordSiteOf(site, { languages: { en: '' }, drupal, ...config }, { visitor: true, ...options })
  const gaps = (langcode?: string, type = TYPE) => (recording.access(langcode)[type] as ListedAccess | undefined)?.gaps
  /** The requests for a part of a list. The one that asks whether an offset is refused names no limit. */
  const parts = () => recording.lines().filter((line) => /offset%5D=\d+&page%5Blimit%5D=(?!50$)/.test(line))
  const gapsById = (langcode?: string, type = TYPE) => (recording.access(langcode)[type] as ListedAccess | undefined)?.gapsById
  /** The requests for a list in the order of its id. */
  const sorted = () => recording.lines().filter((line) => line.includes('sort=drupal_internal__'))
  return { ...recording, gaps, gapsById, parts, sorted }
}
const o = (count: number): string => 'o'.repeat(count)
const x = (count: number): string => 'x'.repeat(count)

describe('a list with places of resources that the reader may not see', () => {
  it.each([
    ['in the middle', `${o(20)}x${o(23)}`],
    ['at the start', `x${o(5)}`],
    ['after the last one', `${o(43)}x`],
    ['at both ends and side by side', `xx${o(7)}xxx${o(3)}x`],
    ['at every other place', 'ox'.repeat(5)],
    ['on a first page that is full', `${o(10)}x${o(39)}${o(4)}`],
    ['on a later page', `${o(60)}xx${o(40)}`],
    ['on the last page, before its first resource', `${o(50)}x${o(3)}`],
    ['over the end of a page', `${o(48)}xxxx${o(3)}`],
    ['on a page of their own', `${o(50)}${x(50)}oo`],
    ['on a last page of their own', `${o(50)}x`],
    ['on a last page that is full', `${o(50)}${o(20)}x${o(29)}`],
  ])('has them after the resource before them: %s', async (_, pattern) => {
    const { code, gaps, out, resources } = await run(siteOf(pattern))
    expect(code, out.join('\n')).toBe(0)
    expect(gaps()).toEqual(gapsIn(pattern))
    expect(resources(TYPE)).toHaveLength([...pattern].filter((letter) => letter === 'o').length)
    expect(out).toContain(`  ${TYPE}: ${[...pattern].filter((letter) => letter === 'x').length} of its resources may not be seen by this reader, and their places are kept`)
  })

  it('takes few requests for each gap, and says how many in all', async () => {
    for (const [pattern, most] of [[`${o(20)}x${o(29)}o`, 7], [`${o(43)}x`, 12], [`${o(9)}x${o(20)}x${o(30)}`, 24]] as const) {
      const { parts, out } = await run(siteOf(pattern))
      expect(parts().length).toBeLessThanOrEqual(most)
      expect(out).toContain(`Requests for the places of resources that the reader may not see, among the requests above: ${parts().length}.`)
    }
  })

  it('is asked for one part where it has none, and for no part where each page is full', async () => {
    const { parts, access, out } = await run(siteOf(o(7)))
    expect(parts()).toEqual(['GET /jsonapi/node/page?page%5Boffset%5D=0&page%5Blimit%5D=7'])
    expect(access()).toEqual({})
    const full = await run(siteOf(o(100)))
    expect(full.parts()).toEqual([])
    expect(full.out.join()).not.toContain('places')
    expect(out.join()).toContain('among the requests above: 1.')
  })

  it('has them under each language, and as an administrator reads it', async () => {
    const both = await run(siteOf('oxo'), { languages: { en: '', es: 'es' } })
    expect(both.gaps('es')).toEqual({ r0: 1 })
    // The administrator reads them, so they are in the snapshot or were dropped from it by a rule.
    const { gaps, parts } = await run(siteOf('oxo'), {}, { visitor: false })
    expect(gaps()).toBeUndefined()
    expect(parts()).toHaveLength(1)
  })

  it('makes a snapshot that the mock still reads', async () => {
    const { folder } = await run(siteOf('oxo'))
    expect(loadDump(join(folder, 'dump')).access!.en![TYPE]).toEqual({ gaps: { r0: 1 } })
  })
})

/** Rows by their id, in the default order. A negative one is not read. */
const numbered = (ids: number[], more: Record<string, unknown> = {}, type = TYPE): Row[] => ids.map((id) => ({
  ...row(type, `n${Math.abs(id)}`, { drupal_internal__nid: Math.abs(id), drupal_internal__vid: 1000 - Math.abs(id), ...more }), ...(id < 0 ? { visitor: 'none' as const } : {}),
}))
const numberedSite = (ids: number[], more: Partial<Site> = {}): Site => ({ types: { [TYPE]: numbered(ids) }, pages: [TYPE], ...more })
/** What the gaps should be in the order the ids are given in. */
const gapsAfter = (ids: number[]): Record<string, number> => {
  const gaps: Record<string, number> = {}
  let last = ''
  for (const id of ids) if (id > 0) last = `n${id}`; else gaps[last] = (gaps[last] ?? 0) + 1
  return gaps
}
const rising = (ids: number[]): number[] => [...ids].sort((a, b) => Math.abs(a) - Math.abs(b))
/** Whole numbers from one to another, with the ones in `hidden` negative. */
const span = (from: number, to: number, hidden: number[] = []): number[] => Array.from({ length: to - from + 1 }, (_, index) => from + index).map((id) => hidden.includes(id) ? -id : id)
const BY_ID = '/jsonapi/node/page?sort=drupal_internal__nid&page%5Boffset%5D=0&page%5Blimit%5D='

describe('the order of the id', () => {
  it.each([
    // Unpublished with a new revision, a node goes to the end of the default list and keeps its place by id.
    ['the ones at the end of the default order are in the middle', [1, 2, 4, 5, 7, 8, -3, -6]],
    ['they are at the start, at the end and side by side', [2, 5, 6, 3, -1, -7, -8, -4]],
    ['both orders are the same', [1, -2, 3, -4]],
    ['the default order falls', [5, -4, -3, 2, 1]],
    ['the list has more pages than one', [...span(1, 130, [20, 49, 50, 51, 52, 120]).filter((id) => id > 0), -20, -49, -50, -51, -52, -120]],
    ['a page by id has none that is read', [...span(1, 50), ...span(101, 103), ...span(51, 100).map((id) => -id)]],
  ])('has a map of its own: %s', async (_, ids) => {
    const { code, gaps, gapsById, out } = await run(numberedSite(ids))
    expect(code, out.join('\n')).toBe(0)
    expect(gaps()).toEqual(gapsAfter(ids))
    expect(gapsById()).toEqual(gapsAfter(rising(ids)))
  })

  it('is asked for only where the default order has gaps, and counts with the others', async () => {
    expect((await run(numberedSite(span(1, 7)))).sorted()).toEqual([])
    const { sorted, parts, out } = await run(numberedSite([1, 3, -2]))
    expect(sorted()[0]).toBe(`GET ${BY_ID}50`)
    expect(sorted().length).toBeLessThanOrEqual(8)
    const asked = new Set([...sorted(), ...parts()])
    expect(out).toContain(`Requests for the places of resources that the reader may not see, among the requests above: ${asked.size}.`)
  })

  it('is asked for in each language', async () => {
    const { gapsById } = await run(numberedSite([1, 3, -2]), { languages: { en: '', es: 'es' } })
    expect(gapsById('es')).toEqual({ n1: 1 })
  })

  it.each([
    ['media--image', 'drupal_internal__mid', 'drupal_internal__vid'],
    ['taxonomy_term--tags', 'drupal_internal__tid', 'drupal_internal__revision_id'],
    ['block_content--basic', 'drupal_internal__id', 'drupal_internal__revision_id'],
  ])('is the one of its own id, for %s', async (type, key, revision) => {
    const rows = [1, 3, -2].map((id) => ({ ...row(type, `n${Math.abs(id)}`, { [revision]: 9 - Math.abs(id), [key]: Math.abs(id) }), ...(id < 0 ? { visitor: 'none' as const } : {}) }))
    const { gapsById, sorted } = await run({ types: { [type]: rows }, pages: [type] })
    expect(gapsById('en', type)).toEqual({ n1: 1 })
    expect(sorted().every((line) => line.includes(`sort=${key}&`))).toBe(true)
  })

  it('has the gaps after a resource that is left out at the one before it by id', async () => {
    const file = (id: number, scheme: string, hidden = false): Row => ({ ...row('file--file', `f${id}`, { drupal_internal__fid: id, uri: { value: `${scheme}://${id}`, url: `/${id}` } }), ...(hidden ? { visitor: 'none' as const } : {}) })
    const { gaps, gapsById } = await run({ types: { 'file--file': [file(5, 'public'), file(3, 'private'), file(2, 'public'), file(4, 'public', true), file(1, 'public', true)] }, pages: ['file--file'] })
    expect(gaps('en', 'file--file')).toEqual({ f2: 2 })
    expect(gapsById('en', 'file--file')).toEqual({ '': 1, f2: 1 })
    const first = await run({ types: { 'file--file': [file(3, 'public'), file(1, 'private'), file(2, 'public', true)] }, pages: ['file--file'] })
    expect(first.gapsById('en', 'file--file')).toEqual({ '': 1 })
  })
})

describe('a type whose order by id is not known', () => {
  const lacks = `The places of resources that a visitor may not see in the lists by id of: ${TYPE}. The pages of the mock can differ from the site's in that order.`

  it.each([
    ['has no internal id', { drupal_internal__nid: undefined }],
    ['has one that is no number', { drupal_internal__nid: 'one' }],
    ['has two that could be it', { drupal_internal__other: 1 }],
  ])('keeps the gaps of the default order where it %s', async (_, more) => {
    const { gaps, gapsById, sorted, out, report } = await run({ types: { [TYPE]: numbered([1, 3, -2], more) }, pages: [TYPE] })
    expect(gaps()).toEqual({ n3: 1 })
    expect(gapsById()).toBeUndefined()
    expect(sorted()).toEqual([])
    expect(out).toContain(`  ${TYPE}: their places by id are not kept, as no resource of it shows which number is its id`)
    expect(report()!.json.lacks).toContain(lacks)
  })

  it.each([400, 403])('keeps the gaps of the default order where Drupal refuses it with a %d', async (status) => {
    const { gaps, gapsById, sorted, out, report } = await run(numberedSite([1, 3, -2], { more: { [`${BY_ID}50`]: { status, body: { errors: [] } } } }))
    expect(gaps()).toEqual({ n3: 1 })
    expect(gapsById()).toBeUndefined()
    expect(sorted()).toHaveLength(1)
    expect(out).toContain(`  ${TYPE}: their places by id are not kept, as Drupal refuses that order`)
    expect(report()!.json.lacks).toContain(lacks)
  })
})

describe('gaps that are found in the default order and not by id', () => {
  const data = (ids: number[]) => numbered(ids).map(({ resource }) => resource)
  const next = (offset: number) => ({ next: { href: `/jsonapi/node/page?page%5Boffset%5D=${offset}` } })
  const neither = async (site: Site, config: Record<string, unknown> = {}) => {
    const { code, access, out, report, ...rest } = await run(site, config)
    expect(code).toBe(0)
    expect(access()[TYPE]).toBeUndefined()
    expect(out.join()).toContain(`${TYPE}: this reader may not see some of its resources, and their places were not found in`)
    expect(report()!.json.lacks.join()).toContain(`in the lists of: ${TYPE}.`)
    return rest
  }

  it.each([
    ['fails', { status: 500, body: {} }],
    ['is no list', { body: { data: null } }],
    ['does not come in time', { hangs: 'before' as const }],
    ['is in another order', { body: { data: data([3, 1]), links: {} } }],
    ['lacks a resource', { body: { data: data([1]), links: {} } }],
    ['has another resource', { body: { data: data([1, 4]), links: {} } }],
    ['goes on after the last place', { body: { data: data([1, 3]), links: next(50) } }],
    ['goes on from its own start', { body: { data: data([1, 3]), links: next(0) } }],
  ])('are all left out where the list by id %s', async (_, answer) => {
    await neither(numberedSite([1, 3, -2], { more: { [`${BY_ID}50`]: answer } }), { politeness: { timeoutMs: 300 } })
  })

  it('are all left out where the two orders have not as many', async () => {
    const whole = Object.fromEntries([50, 2].map((limit) => [`${BY_ID}${limit}`, { body: { data: data([1, 3]), links: {} } }]))
    await neither(numberedSite([1, 3, -2], { more: whole }))
  })

  it('are all left out where the search by id takes more than 200 requests', async () => {
    const hidden = Array.from({ length: 300 }, (_, index) => 2 * index + 1)
    const ids = span(1, 600, hidden)
    const { parts } = await neither(numberedSite([...ids.filter((id) => id > 0), ...ids.filter((id) => id < 0)]))
    expect(parts().filter((line) => line.includes('sort='))).toHaveLength(200)
  })
})

describe('a list that the reader may see nothing of', () => {
  it.each([2, 3, 50, 51, 120])('has all of its %d places at the start', async (count) => {
    const { gaps, gapsById, sorted, out, resources, report } = await run(siteOf(x(count)))
    expect(gaps()).toEqual({ '': count })
    // Every order of a list that shows nothing is the same, so it is not asked for by id.
    expect(gapsById()).toEqual({ '': count })
    expect(sorted()).toEqual([])
    expect([...out, ...report()!.json.lacks].join()).not.toContain('by id')
    expect(resources(TYPE)).toBeUndefined()
    expect(report()!.json.types).toMatchObject([{ type: TYPE, read: 0, kept: 0 }])
  })

  it.each([0, 1])('has no record with %d places, as Drupal answers the two the same', async (count) => {
    const { access, parts } = await run(siteOf(x(count)))
    expect(access()).toEqual({})
    expect(parts()).toHaveLength(1)
  })
})

describe('a list that is not searched', () => {
  it('is one of configuration', async () => {
    const config = rowsOf('oxo').map(({ resource, ...rest }) => ({ ...rest, resource: { ...resource, attributes: { dependencies: {} } } }))
    const site = { types: { [TYPE]: config }, pages: [TYPE] }
    const probe = '/jsonapi/node/page?filter%5Bid.decoupled_drupal_mock%5D=x'
    for (const given of [{ ...site, config: [TYPE] }, { ...site, more: { [probe]: { status: 403, body: {} } } }]) {
      const { parts, access } = await run(given)
      expect(parts()).toEqual([])
      expect(access()).toEqual({})
    }
  })

  it('is none of content with a field called `dependencies`', async () => {
    const content = rowsOf('oxo').map(({ resource, ...rest }) => ({ ...rest, resource: { ...resource, attributes: { dependencies: 'Soil' } } }))
    const { gaps } = await run({ types: { [TYPE]: content }, pages: [TYPE] })
    expect(gaps()).toEqual({ r0: 1 })
  })

  it('is one of a site that names what it omits', async () => {
    const site = siteOf('oxo', { types: { 'block--block': [row('block--block', 'open', { dependencies: {} })], [TYPE]: rowsOf('oxo') }, omits: { 'block--block': ['shut'] } })
    const { parts, access } = await run(site)
    expect(parts()).toEqual([])
    expect(access()[TYPE]).toBeUndefined()
    expect((await run(siteOf('oxo'), { drupal: { ...drupal, jsonapiDebug: true } })).parts()).toEqual([])
    const named = await run({ types: { [TYPE]: rowsOf('oxo') }, omits: { [TYPE]: ['r1'] } }, { sanitize: { types: { [TYPE]: 'keep' } } })
    expect(named.parts()).toEqual([])
    expect(named.access()[TYPE]).toEqual({ omitted: ['r1'], phantom: ['r1'] })
  })

  it('is one of a release that always names them, unless a page is short and names none', async () => {
    const old = { drupal: { ...drupal, core: '11.4.0' } }
    expect((await run(siteOf('oxo'), old)).parts()).toEqual([])
    expect((await run(siteOf(`ox${o(60)}`), old)).gaps()).toEqual({ r0: 1 })
  })

  it('is one that a preset is recorded from', async () => {
    const { base, seen } = await serve(({ url }) => (url === '/jsonapi' ? { body: { links: { [TYPE]: { href: '/jsonapi/node/page' } } } } : url.startsWith('/jsonapi/node/page?page') ? { body: { data: [], links: { ...(url.includes('offset') ? {} : { next: { href: '/jsonapi/node/page?page%5Boffset%5D=50' } }) } } } : undefined))
    await crawl({ baseUrl: base, out: join(mkdtempSync(join(tmpdir(), 'gaps-')), 'dump'), preset: 't', languages: { en: '' }, defaultLanguage: 'en', drupal, log: () => undefined })
    expect(seen.filter(({ url }) => url.includes('limit%5D=')).map(({ url }) => url)).toEqual(['/jsonapi/node/page?page%5Blimit%5D=50'])
  })
})

describe('a gap after a resource that is left out', () => {
  const file = (id: string, scheme: string): Row => row('file--file', id, { uri: { value: `${scheme}://${id}`, url: `/${id}` } })
  const hidden: Row = { ...file('hidden', 'public'), visitor: 'none' }

  it('comes after the one before it that stays, with that one\'s own', async () => {
    const files = [file('a', 'public'), hidden, file('b', 'private'), hidden, hidden, file('c', 'public')]
    const { gaps } = await run({ types: { 'file--file': files }, pages: ['file--file'] })
    expect(gaps('en', 'file--file')).toEqual({ a: 3 })
    const first = await run({ types: { 'file--file': [file('b', 'private'), hidden, file('c', 'public'), hidden] }, pages: ['file--file'] })
    expect(first.gaps('en', 'file--file')).toEqual({ '': 1, c: 1 })
  })

  it('is at the start of both orders where no resource stays, even with no order by id known', async () => {
    const files = [file('a', 'private'), hidden, file('b', 'private'), hidden, hidden]
    const known = files.map((one, index) => ({ ...one, resource: { ...one.resource, attributes: { ...one.resource.attributes, drupal_internal__fid: 9 - index } } }))
    for (const rows of [files, known]) {
      const { gaps, gapsById, resources, report, out } = await run({ types: { 'file--file': rows }, pages: ['file--file'] })
      expect(resources('file--file') ?? []).toEqual([])
      expect(gaps('en', 'file--file')).toEqual({ '': 3 })
      expect(gapsById('en', 'file--file')).toEqual({ '': 3 })
      expect(report()!.json.lacks.join()).not.toContain('in the lists by id')
      // The log says what the snapshot has, and not what was known before the files were left out.
      expect(out).toContain('  file--file: 3 of its resources may not be seen by this reader, and their places are kept')
      expect(out.join()).not.toContain('their places by id are not kept')
    }
  })

  it('is told of in the log of each language, once it is known what is left out', async () => {
    const site = siteOf('oxo', { types: { [TYPE]: rowsOf('oxo'), 'acme--note': rowsOf('oxo', 'acme--note') }, pages: [TYPE, 'acme--note'] })
    const { out } = await run(site, { languages: { en: '', es: 'es' }, sanitize: { types: { 'acme--note': 'keep' } } })
    const lines = out.filter((line) => line.includes('their places'))
    expect(lines).toEqual(['en', 'es'].flatMap(() => [TYPE, 'acme--note'].flatMap((type) => [`  ${type}: 1 of its resources may not be seen by this reader, and their places are kept`, `  ${type}: their places by id are not kept, as no resource of it shows which number is its id`])))
    expect(out.indexOf(lines[0]!)).toBeGreaterThan(out.findIndex((line) => line.startsWith('Types left out')))
  })

  it('goes where its type is left out', async () => {
    const mail = rowsOf('oxo', 'acme--mail').map(({ resource, ...rest }) => ({ ...rest, resource: { ...resource, attributes: { recipient_address: 'a', body_html: 'b' } } }))
    const { access, parts, out } = await run({ types: { 'acme--mail': mail }, pages: ['acme--mail'] })
    expect(parts()).not.toEqual([])
    expect(access()).toEqual({})
    expect(out.join()).not.toContain('their places')
  })
})

describe('gaps that cannot be placed', () => {
  const unplaced = `  ${TYPE}: this reader may not see some of its resources, and their places were not found in`

  it('are more than the most requests for a type can find', async () => {
    const { code, gaps, parts, out, report } = await run(siteOf('ox'.repeat(300)))
    expect(code).toBe(0)
    expect(gaps()).toBeUndefined()
    expect(parts()).toHaveLength(200)
    expect(out).toContain(`${unplaced} 200 requests, so the mock's pages leave them out`)
    expect(report()!.json.lacks).toContain(`The places of resources that a visitor may not see in the lists of: ${TYPE}. The pages of the mock can differ from the site's there.`)
  })

  it.each([
    ['fails', { status: 500, body: {} }],
    ['is no list', { body: { data: null } }],
    ['has another order', { body: { data: rowsOf('ooo').map(({ resource }) => resource).reverse(), links: {} } }],
    ['has more resources than the page had', { body: { data: rowsOf('oooo').map(({ resource }) => resource), links: {} } }],
    ['does not come in time', { hangs: 'before' as const }],
  ])('are those of a list whose part %s', async (_, answer) => {
    const { code, gaps, out } = await run(siteOf(`ox${o(2)}`, { more: { '/jsonapi/node/page?page%5Boffset%5D=0&page%5Blimit%5D=3': answer } }), { politeness: { timeoutMs: 300 } })
    expect(code).toBe(0)
    expect(gaps()).toBeUndefined()
    expect(out).toContain(`${unplaced} 1 requests, so the mock's pages leave them out`)
  })

  it('are those of a list that grew shorter while it was read', async () => {
    const less = { body: { data: [], links: { next: { href: '/jsonapi/node/page?page%5Boffset%5D=1' } } } }
    const more = Object.fromEntries([25, 12, 6, 3].map((limit) => [`/jsonapi/node/page?page%5Boffset%5D=0&page%5Blimit%5D=${limit}`, less]))
    const { gaps, out } = await run(siteOf(`${o(48)}x${o(10)}`, { more }))
    expect(gaps()).toBeUndefined()
    expect(out.join()).toContain('were not found in')
  })

  it('are those of a list whose last page lost a resource after it was read', async () => {
    const [, b] = rowsOf(`${o(51)}`).slice(49).map(({ resource }) => resource)
    const pattern = `o${x(49)}oxo`
    const last = '/jsonapi/node/page?page%5Boffset%5D=50&page%5Blimit%5D='
    const more = { [`${last}2`]: { body: { data: [b], links: {} } }, [`${last}1`]: { body: { data: [b], links: {} } } }
    expect((await run(siteOf(pattern))).gaps()).toEqual({ r0: 49, r50: 1 })
    const { gaps, out, report } = await run(siteOf(pattern, { more }))
    expect(gaps()).toBeUndefined()
    expect(out.join()).toContain(unplaced)
    expect(report()!.json.lacks.join()).toContain(`in the lists of: ${TYPE}.`)
  })

  it('count towards the most requests of a run', async () => {
    const { code, lines } = await run(siteOf('ox'.repeat(300)), { politeness: { maxRequests: 60 } })
    expect(code).toBe(4)
    expect(lines()).toHaveLength(60)
  })
})

describe('the plan of a recording', () => {
  it('says that the number of these requests is not known, where the site may keep silent', async () => {
    const line = '  Parts of a list with resources that the reader may not see, where the site does not name them. How many cannot be told before, and it is 200 at most for a type in one language, and 200 more in the order of its id'
    expect((await run(siteOf('ox'), {}, { flags: ['--plan'] })).out).toContain(line)
    expect((await run(siteOf('ox'), { drupal: { ...drupal, jsonapiDebug: true } }, { flags: ['--plan'] })).out).not.toContain(line)
  })
})
