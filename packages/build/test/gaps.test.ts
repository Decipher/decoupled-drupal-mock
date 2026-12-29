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
  return { ...recording, gaps, parts }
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

describe('a list that the reader may see nothing of', () => {
  it.each([2, 3, 50, 51, 120])('has all of its %d places at the start', async (count) => {
    const { gaps, resources, report } = await run(siteOf(x(count)))
    expect(gaps()).toEqual({ '': count })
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
    const { parts, access } = await run({ types: { [TYPE]: config }, pages: [TYPE] })
    expect(parts()).toEqual([])
    expect(access()).toEqual({})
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

  it('goes where its type is left out', async () => {
    const mail = rowsOf('oxo', 'acme--mail').map(({ resource, ...rest }) => ({ ...rest, resource: { ...resource, attributes: { recipient_address: 'a', body_html: 'b' } } }))
    const { access, parts } = await run({ types: { 'acme--mail': mail }, pages: ['acme--mail'] })
    expect(parts()).not.toEqual([])
    expect(access()).toEqual({})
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

  it('count towards the most requests of a run', async () => {
    const { code, lines } = await run(siteOf('ox'.repeat(300)), { politeness: { maxRequests: 60 } })
    expect(code).toBe(4)
    expect(lines()).toHaveLength(60)
  })
})

describe('the plan of a recording', () => {
  it('says that the number of these requests is not known, where the site may keep silent', async () => {
    const line = '  Parts of a list with resources that the reader may not see, where the site does not name them. How many cannot be told before, and it is 200 at most for a type in one language'
    expect((await run(siteOf('ox'), {}, { flags: ['--plan'] })).out).toContain(line)
    expect((await run(siteOf('ox'), { drupal: { ...drupal, jsonapiDebug: true } }, { flags: ['--plan'] })).out).not.toContain(line)
  })
})
