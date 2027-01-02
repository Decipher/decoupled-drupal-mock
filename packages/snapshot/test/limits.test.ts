/** Limits on how much of a type is read: what is asked of the site, and what the snapshot then says of the type. */

import type { Resource } from 'decoupled-drupal-mock'
import { afterEach, describe, expect, it } from 'vitest'
import type { RecordContext } from '../src/record/context'
import { requestLimits } from '../src/record/past-limits'
import { recordSiteOf, row, withDrafts } from './sanitize-site'
import type { Row, Site } from './sanitize-site'
import { closeServers } from './serve'
import type { Answer } from './serve'

afterEach(closeServers)

const PAGE = 'node--page'
const LIST = '/jsonapi/node/page'
const NEWEST = 'sort=-created%2Cid&'
const two = (value: number): string => String(value).padStart(3, '0')
const page = (nid: number, more: Record<string, unknown> = {}, relationships: Record<string, unknown> = {}): Row => row(PAGE, `p${two(nid)}`, { drupal_internal__nid: nid, title: `Page ${nid}`, status: true, created: nid, ...more }, relationships)
const hidden = (given: Row): Row => ({ ...given, visitor: 'none' })
/** Pages with the ids from 1 on, in the order of their ids. The highest one is the newest. */
const pages = (count: number, change: (row: Row, nid: number) => Row = (given) => given): Row[] => Array.from({ length: count }, (_, index) => change(page(index + 1), index + 1))
const siteOf = (rows: Row[], more: Partial<Site> = {}): Site => ({ types: { [PAGE]: rows }, pages: [PAGE], ...more })
const ONE = { languages: { en: '' } }
const limits = (rule: Record<string, number>, type = PAGE) => ({ ...ONE, limits: { [type]: rule } })
const idsOf = (resources: Resource[] | undefined): string[] => (resources ?? []).map(({ id }) => id)
type Run = Awaited<ReturnType<typeof recordSiteOf>>
/** The pages of the list that were asked for, without the probes of its fields, each with who asked. */
const asked = ({ seen }: Run): string[] => seen.filter(({ url }) => url.startsWith(`${LIST}?`) && /page%5Blimit%5D=50/.test(url) && !url.includes('filter')).map(({ url, headers }) => `${headers.authorization ? 'admin' : 'visitor'} ${url.slice(LIST.length + 1)}`)
const limitsIn = (run: Run): unknown => (run.manifest() as unknown as { snapshot: { limits: unknown } }).snapshot.limits
const run = async (...given: Parameters<typeof recordSiteOf>): Promise<Run> => {
  const made = await recordSiteOf(...given)
  expect(made.code, made.out.join('\n')).toBe(0)
  return made
}

/** What the run says of a type where it found nothing that the reader gets. */
const NONE_FOUND = 'Nothing that this reader gets was found in the places that were read. Later ones can have some, so raise or remove the limit to look further'

describe('a type limited to its newest', () => {
  it('is read newest first, and no page past the limit is asked for', async () => {
    const rows = pages(120)
    const limited = await run(siteOf(rows), limits({ newest: 2 }))
    expect(idsOf(limited.resources(PAGE))).toEqual(['p119', 'p120'])
    expect(asked(limited)).toEqual([`admin ${NEWEST}page%5Blimit%5D=50`, `visitor ${NEWEST}page%5Blimit%5D=50`])
    const whole = await run(siteOf(rows), ONE)
    expect(asked(whole)).toHaveLength(6)
    expect(limited.seen.length).toBeLessThan(whole.seen.length / 5)
    expect(limitsIn(limited)).toEqual({ [PAGE]: { newest: 2, kept: 2 } })
    expect(limitsIn(whole)).toEqual({})
  })

  it.each([
    ['rises', (rows: Row[]) => rows, ['p116', 'p117', 'p118', 'p119', 'p120']],
    ['falls', (rows: Row[]) => [...rows].reverse(), ['p120', 'p119', 'p118', 'p117', 'p116']],
    // Two of them are on the first page and tell their places. The others come after it.
    ['is mixed', (rows: Row[]) => [rows[117]!, rows[3]!, rows[119]!, ...rows.filter((_, index) => ![3, 117, 119].includes(index))], ['p118', 'p120', 'p116', 'p117', 'p119']],
  ])('is in the order of the site where that %s, which takes no request more', async (_, order, expected) => {
    const made = await run(siteOf(order(pages(120))), limits({ newest: 5 }))
    expect(idsOf(made.resources(PAGE))).toEqual(expected)
    expect(asked(made)).toHaveLength(2)
  })

  it('is read page by page as far as the limit goes', async () => {
    const made = await run(siteOf(pages(160)), limits({ newest: 60 }))
    expect(idsOf(made.resources(PAGE))).toEqual(idsOf(pages(160).slice(100).map(({ resource }) => resource)))
    expect(asked(made)).toEqual(['admin', 'visitor'].flatMap((reader) => [`${reader} ${NEWEST}page%5Blimit%5D=50`, `${reader} ${NEWEST}page%5Boffset%5D=50&page%5Blimit%5D=50`]))
    expect(limitsIn(made)).toEqual({ [PAGE]: { newest: 60, kept: 60 } })
  })

  it('says how many the site has, where the last page that was read tells', async () => {
    const made = await run(siteOf(pages(5)), limits({ newest: 2 }))
    expect(limitsIn(made)).toEqual({ [PAGE]: { newest: 2, kept: 2, of: 5 } })
    expect(made.out).toContain(`  ${PAGE}: the newest 2 of 5 were read, and the rest were not`)
  })

  it('is no limited type where the site has no more than that, and is read in the order of the site', async () => {
    const rows = [page(2, { created: 9 }), page(1, { created: 1 }), page(3, { created: 5 })]
    const made = await run(siteOf(rows), limits({ newest: 3 }))
    expect(idsOf(made.resources(PAGE))).toEqual(['p002', 'p001', 'p003'])
    expect(limitsIn(made)).toEqual({})
    expect(made.report()!.json.limits).toEqual([])
  })

  it('is read in the order of the site where the site does not sort it so, and says it', async () => {
    const rows = pages(120, (given) => ({ resource: { ...given.resource, attributes: { drupal_internal__nid: given.resource.attributes!.drupal_internal__nid, title: 'Page', status: true } } }))
    const made = await run(siteOf(rows), limits({ newest: 2 }))
    expect(idsOf(made.resources(PAGE))).toEqual(['p001', 'p002'])
    expect(limitsIn(made)).toEqual({ [PAGE]: { newest: 2, order: 'first', kept: 2 } })
    expect(made.out).toContain(`  ${PAGE}: it could not be read newest first, so the first 2 in the order of the site were kept, and the rest were not`)
    expect(made.report()!.markdown).toContain('| `node--page` | newest 2 | the order of the site, as the type could not be read newest first | 2 | more |')
  })

  it('is read by both in the order of the site where only a visitor may not sort it so', async () => {
    const rows = pages(5)
    const refused = { status: 403, body: { errors: [{ status: '403', detail: 'No.' }] } }
    const sorted = { body: { data: [...rows].reverse().map(({ resource }) => resource), links: {} } }
    const made = await run(siteOf(rows, { more: { [`${LIST}?${NEWEST}page%5Blimit%5D=50`]: (admin) => admin ? sorted : refused } }), limits({ newest: 2 }))
    expect(idsOf(made.resources(PAGE))).toEqual(['p001', 'p002'])
    expect(limitsIn(made)).toEqual({ [PAGE]: { newest: 2, order: 'first', kept: 2, of: 5 } })
    expect(made.access()[PAGE]).toBeUndefined()
  })

  it('stays with the newest where a visitor may not list the type at all', async () => {
    const made = await run(siteOf(pages(5), { forbids: [PAGE] }), { ...limits({ newest: 2 }), sanitize: { types: { [PAGE]: 'keep' } } })
    expect(idsOf(made.resources(PAGE))).toEqual(['p004', 'p005'])
    expect(made.access()[PAGE]).toMatchObject({ forbidden: true })
  })

  it('is still a limited type where the site gets more of it before the list is read once more', async () => {
    const rows = pages(3)
    const list = (given: Row[]) => ({ body: { data: given.map(({ resource }) => resource), links: {} } })
    const sorted = (admin: boolean) => list(admin ? [rows[1]!, rows[0]!] : [...rows].reverse())
    const made = await run(siteOf(rows, { more: { [`${LIST}?${NEWEST}page%5Blimit%5D=50`]: sorted } }), limits({ newest: 2 }))
    expect(idsOf(made.resources(PAGE))).toEqual(['p001', 'p002'])
    expect(limitsIn(made)).toEqual({ [PAGE]: { newest: 2, kept: 2, of: 3 } })
    expect(made.access()[PAGE]).toBeUndefined()
  })

  describe('of which a sorted list has none', () => {
    const SORTED = `${LIST}?${NEWEST}page%5Blimit%5D=50`
    const empty = { body: { data: [], links: {} } }
    const line = `  ${PAGE}: it could not be read newest first, so the first 2 of 5 in the order of the site were kept, and the rest were not`

    it.each([['a visitor', true], ['an administrator', false]])('keeps its first in the order of the site for %s, and says it', async (_, visitor) => {
      const more = { [SORTED]: empty, [`${LIST}?sort=id&page%5Blimit%5D=50`]: empty }
      const made = await run(siteOf(pages(5), { more }), limits({ newest: 2 }), { visitor })
      expect(idsOf(made.resources(PAGE))).toEqual(['p001', 'p002'])
      expect(limitsIn(made)).toEqual({ [PAGE]: { newest: 2, order: 'first', kept: 2, of: 5 } })
      expect(made.out).toContain(line)
      expect(made.out.join('\n')).not.toContain(NONE_FOUND)
      expect(made.access()[PAGE]).toBeUndefined()
    })

    it('is read by both in the order of the site where only a visitor gets none', async () => {
      const rows = pages(5)
      const sorted = { body: { data: [...rows].reverse().map(({ resource }) => resource), links: {} } }
      const made = await run(siteOf(rows, { more: { [SORTED]: (admin) => admin ? sorted : empty } }), limits({ newest: 2 }))
      expect(idsOf(made.resources(PAGE))).toEqual(['p001', 'p002'])
      expect(limitsIn(made)).toEqual({ [PAGE]: { newest: 2, order: 'first', kept: 2, of: 5 } })
      expect(made.out).toContain(line)
      expect(made.access()[PAGE]).toBeUndefined()
    })

    it.each([
      ['gets none in the order of the site either', 5, hidden, 1],
      ['has places in the sorted list', 120, hidden, 0],
      ['gets older ones in the sorted list', 5, (given: Row, nid: number) => nid > 3 ? hidden(given) : given, 0],
    ])('stays with the newest where a visitor %s', async (_, count, change, extra) => {
      const made = await run(siteOf(pages(count, change)), { ...limits({ newest: 2 }), sanitize: { types: { [PAGE]: 'keep' } } })
      expect(idsOf(made.resources(PAGE))).toEqual([`p${two(count - 1)}`, `p${two(count)}`])
      expect(asked(made)).toEqual([`admin ${NEWEST}page%5Blimit%5D=50`, `visitor ${NEWEST}page%5Blimit%5D=50`, ...Array.from({ length: extra }, () => 'visitor page%5Blimit%5D=50')])
    })
  })

  it('is left out as before where the site cannot list it', async () => {
    const down = { status: 500, body: {} }
    const made = await run(siteOf(pages(5), { more: { [`${LIST}?${NEWEST}page%5Blimit%5D=50`]: down, [`${LIST}?page%5Blimit%5D=50`]: down, [LIST]: down } }), limits({ newest: 2 }))
    expect(made.resources(PAGE)).toBeUndefined()
    expect(limitsIn(made)).toEqual({})
  })
})

describe('a type limited to its first', () => {
  it('is read in the order of the site, by both readers', async () => {
    const made = await run(siteOf(pages(120)), limits({ first: 2 }))
    expect(idsOf(made.resources(PAGE))).toEqual(['p001', 'p002'])
    expect(asked(made)).toEqual(['admin page%5Blimit%5D=50', 'visitor page%5Blimit%5D=50'])
    expect(limitsIn(made)).toEqual({ [PAGE]: { first: 2, kept: 2 } })
  })

  it('is limited for a visitor\'s snapshot too, whether or not it is sanitized', async () => {
    for (const unsanitized of [false, true]) {
      const made = await run(siteOf(pages(120)), limits({ first: 2 }), { visitor: true, unsanitized })
      expect(idsOf(made.resources(PAGE))).toEqual(['p001', 'p002'])
      expect(asked(made)).toEqual(['visitor page%5Blimit%5D=50'])
      expect(limitsIn(made)).toEqual({ [PAGE]: { first: 2, kept: 2 } })
    }
  })

  it('does not take a page for hidden where a visitor gets the list in another order', async () => {
    const rows = pages(5)
    const other = { body: { data: [...rows].reverse().map(({ resource }) => resource), links: { next: { href: `${LIST}?page%5Boffset%5D=50&page%5Blimit%5D=50` } } } }
    const own = { body: { data: rows.map(({ resource }) => resource), links: {} } }
    const made = await run(siteOf(rows, { more: { [`${LIST}?page%5Blimit%5D=50`]: (admin) => admin ? own : other } }), limits({ first: 2 }))
    expect(made.access()[PAGE]).toBeUndefined()
    expect(idsOf(made.resources(PAGE))).toEqual(['p001', 'p002'])
  })

  describe('that the reader gets none of', () => {
    const LAST = 'sort=id&page%5Blimit%5D=50'
    /** The pages of the list without the probe of a hidden field, as `asked` gives them, by the reader and the offset. */
    const starts = (made: Run): string[] => asked(made).map((line) => line.replace(/page%5Blimit%5D=50$/, '').replace(/page%5Boffset%5D=/, '').replace(/&$/, ''))

    it.each([['newest', NEWEST.slice(0, -1)], ['first', '']])('is read as far as the places of its %s, and is a limited type', async (rule, sort) => {
      const made = await run(siteOf(pages(1000, hidden)), limits({ [rule]: 120 }), { visitor: true })
      const at = (offset: string): string => `visitor ${[sort, offset].filter(Boolean).join('&')}`
      expect(starts(made)).toEqual([at(''), at('50'), at('100'), 'visitor sort=id'])
      expect(asked(made).at(-1)).toBe(`visitor ${LAST}`)
      expect(made.resources(PAGE)).toBeUndefined()
      expect(limitsIn(made)).toEqual({ [PAGE]: { [rule]: 120, kept: 0 } })
      expect(made.out).toContain(`  ${PAGE}: the ${rule} 120 were read, and the rest were not. ${NONE_FOUND}`)
      expect(made.access()[PAGE]).toBeUndefined()
    })

    it('is read on where only the start of the list is hidden, and keeps as many as before', async () => {
      // An id says nothing of the age of its resource.
      const scattered = pages(1000, (given, nid) => ({ resource: { ...given.resource, id: `p${two(nid * 7 % 1000)}` }, ...(nid <= 300 ? { visitor: 'none' } : {}) }))
      const made = await run(siteOf(scattered), limits({ first: 10 }), { visitor: true })
      expect(made.resources(PAGE)!.map(({ attributes }) => attributes!.drupal_internal__nid)).toEqual([301, 302, 303, 304, 305, 306, 307, 308, 309, 310])
      expect(asked(made).filter((line) => line.endsWith(LAST))).toHaveLength(1)
    })

    it('may have some that were not found, which the run says', async () => {
      // The ids rise with the places, so the page in their order is hidden too.
      const made = await run(siteOf(pages(400, (given, nid) => nid <= 300 ? hidden(given) : given)), limits({ first: 10 }), { visitor: true })
      expect(asked(made)).toEqual(['visitor page%5Blimit%5D=50', `visitor ${LAST}`])
      expect(limitsIn(made)).toEqual({ [PAGE]: { first: 10, kept: 0 } })
      expect(made.out).toContain(`  ${PAGE}: the first 10 were read, and the rest were not. ${NONE_FOUND}`)
    })

    it('is read to its end where the site refuses the order of the ids', async () => {
      const made = await run(siteOf(pages(300, hidden), { more: { [`${LIST}?${LAST}`]: { status: 400, body: { errors: [{ status: '400' }] } } } }), limits({ first: 10 }), { visitor: true })
      expect(asked(made)).toHaveLength(7)
      expect(limitsIn(made)).toEqual({})
    })

    // Drupal leaves out of a sorted list all that the reader may not see, where no module says what they may filter.
    it.each([['a visitor', true], ['an administrator', false]])('is not read whole in the order of the site where %s gets an empty list by creation time', async (_, visitor) => {
      const nobody = pages(1000, hidden)
      const empty = { body: { data: [], links: {} } }
      const next = (offset: number) => ({ body: { data: [], links: offset < 950 ? { next: { href: `${LIST}?page%5Boffset%5D=${offset + 50}&page%5Blimit%5D=50` } } : {} } })
      const more = { [`${LIST}?${NEWEST}page%5Blimit%5D=50`]: empty, [`${LIST}?${LAST}`]: empty, [`${LIST}?page%5Blimit%5D=50`]: next(0), ...Object.fromEntries(Array.from({ length: 19 }, (_unused, index) => [`${LIST}?page%5Boffset%5D=${(index + 1) * 50}&page%5Blimit%5D=50`, next((index + 1) * 50)])) }
      const made = await run(siteOf(nobody, { more }), limits({ newest: 100 }), { visitor })
      expect(asked(made).filter((line) => !line.startsWith('visitor') || visitor)).toHaveLength(4)
      expect(asked(made).filter((line) => line.startsWith('visitor'))).toHaveLength(visitor ? 4 : 1)
      expect(limitsIn(made)).toEqual({ [PAGE]: { newest: 100, order: 'first', kept: 0 } })
    })
  })
})

describe('a type that a visitor gets in another order', () => {
  /** A site whose visitor gets a list without `p001`, which is asked for by its id and answers as given. */
  const siteWith = (rows: Row[], one: () => Answer): Site => {
    const list = (given: Row[]) => ({ body: { data: given.map(({ resource }) => resource), links: {} } })
    return siteOf(rows, { more: { [`${LIST}?page%5Blimit%5D=50`]: (admin) => list(admin ? rows : rows.slice(1).reverse()), [`${LIST}/p001`]: one } })
  }
  const failed = { status: 500, body: { errors: [{ status: '500' }] } }

  it('has a resource that the site failed to answer read again', async () => {
    const rows = pages(5)
    let asks = 0
    const made = await run(siteWith(rows, () => asks++ ? { body: { data: rows[0]!.resource } } : failed), limits({ first: 2 }))
    expect(asks).toBe(2)
    expect(made.access()[PAGE]).toBeUndefined()
  })

  it('stops the recording where that failure stays, and takes a refusal for an answer', async () => {
    const stopped = await recordSiteOf(siteWith(pages(5), () => failed), limits({ first: 2 }))
    expect(stopped.code).toBe(2)
    expect(stopped.out.join('\n')).toContain(`GET ${LIST}/p001 answered 500, so whether a visitor may read it is not known.`)
    const refused = await run(siteWith(pages(5), () => ({ status: 403, body: { errors: [{ status: '403' }] } })), limits({ first: 2 }))
    expect(refused.access()[PAGE]).toMatchObject({ visible: ['p002'] })
  })
})

describe('the rule of a type', () => {
  it('is the exact one, then the longest pattern, then the one that reads least', async () => {
    const types = Object.fromEntries(['node--a', 'node--ab', 'node--c', 'media--a'].map((type) => [type, [1, 2, 3, 4, 5].map((nid) => row(type, `${type}-${nid}`, { status: true, title: 'Row' }))]))
    const made = await run({ types }, { ...ONE, limits: { 'node--*': { first: 4 }, 'node--a*': { first: 3 }, 'node--a': { first: 2 }, '*--c': { first: 1 }, 'n*--c': { first: 3 } } })
    expect(Object.fromEntries(Object.keys(types).map((type) => [type, made.resources(type)!.length]))).toEqual({ 'node--a': 2, 'node--ab': 3, 'node--c': 4, 'media--a': 5 })
  })

  it('is named where nothing on the site fits it, and stops a strict run', async () => {
    const config = { ...ONE, limits: { 'node--nothing': { first: 2 } } }
    const line = '`limits.node--nothing` matched nothing on the site. Check how it is spelt.'
    expect((await run(siteOf(pages(2)), config)).out).toContain(line)
    expect((await run(siteOf(pages(2)), config, { unsanitized: true })).out).toContain(line)
    expect((await recordSiteOf(siteOf(pages(2)), config, { flags: ['--strict'] })).code).toBe(3)
  })

  it('holds one of the two orders', async () => {
    for (const rule of [{}, { newest: 1, first: 1 }]) {
      const { code, out, seen } = await recordSiteOf(siteOf(pages(2)), limits(rule))
      expect({ code, seen }).toEqual({ code: 1, seen: [] })
      expect(out.at(-1)).toBe('`limits.node--page` must have either `newest` or `first`.')
    }
  })

  it('does not hold for the accounts that are read as something refers to them', async () => {
    const accounts = [1, 2, 3].map((uid) => row('user--user', `u${uid}`, { drupal_internal__uid: uid, name: `planted ${uid}`, mail: `p${uid}@planted.test` }))
    const rows = pages(3, (given, nid) => page(nid, {}, { uid: { data: { type: 'user--user', id: `u${nid}` } } }))
    const site = { types: { [PAGE]: rows, 'user--user': accounts } }
    const made = await run(site, limits({ first: 1 }, 'user--user'))
    expect(made.resources('user--user')).toHaveLength(3)
    expect(limitsIn(made)).toEqual({})
    expect(made.out).toContain('`limits` does not hold for user--user, as only the accounts that are kept are read, each by its id.')
    const all = await run(site, { ...limits({ first: 1 }, 'user--user'), sanitize: { users: { keep: 'all' } } })
    expect(all.resources('user--user')).toHaveLength(1)
  })

  it('is shown in the plan', async () => {
    const { out } = await run(siteOf(pages(2)), { ...ONE, limits: { [PAGE]: { newest: 500 } } }, { flags: ['--plan'] })
    expect(out).toContain('  node--page: decided after reading, the newest 500 at most')
    expect((await run(siteOf(pages(2)), limits({ first: 5 }), { flags: ['--plan'], unsanitized: true })).out).toContain('  node--page, the first 5 at most')
  })
})

describe('what a limited type says of who reads it', () => {
  it('is of the pages it has alone', async () => {
    // The newest is a draft, the one before it is hidden, and so is one past the limit.
    const rows = pages(120, (given, nid) => nid === 120 ? hidden(page(nid, { status: false })) : nid === 118 || nid === 100 ? hidden(given) : given)
    const made = await run(siteOf(rows), withDrafts(limits({ newest: 4 })))
    expect(idsOf(made.resources(PAGE))).toEqual(['p117', 'p119', 'p120'])
    const entry = made.access()[PAGE] as Record<string, unknown>
    expect(entry.visible).toEqual(['p119', 'p117'])
    expect(entry).toHaveProperty('unpublished')
    for (const key of ['gaps', 'gapsById', 'phantom', 'omitted']) expect(entry).not.toHaveProperty(key)
    expect(limitsIn(made)).toEqual({ [PAGE]: { newest: 4, kept: 3 } })
    expect(made.out.join('\n')).not.toContain('their places')
  })

  it('has no gaps for a visitor, and no search for them', async () => {
    const rows = pages(120, (given, nid) => nid % 2 ? given : hidden(given))
    const made = await run(siteOf(rows), limits({ first: 10 }), { visitor: true })
    expect(idsOf(made.resources(PAGE))).toHaveLength(10)
    expect(made.access()[PAGE]).toBeUndefined()
    expect(made.lines().filter((line) => line.includes('page%5Boffset%5D') && !line.includes('page%5Boffset%5D=0'))).toEqual([])
  })

  it('names nothing that Drupal omits and that was not read', async () => {
    const rows = pages(5, (given, nid) => nid === 2 || nid === 5 ? hidden(given) : given)
    const site = { types: { [PAGE]: rows }, omits: { [PAGE]: ['p002', 'p005'] } }
    const keep = { ...limits({ first: 3 }), sanitize: { types: { [PAGE]: 'keep' } } }
    const made = await run(site, keep)
    expect(made.access()[PAGE]).toMatchObject({ visible: ['p001', 'p003'], omitted: ['p002'] })
    expect(made.access()[PAGE]).not.toHaveProperty('phantom')
    expect(made.resources(PAGE)).toHaveLength(3)
  })

  it('keeps the order configuration was first read in', async () => {
    const blocks = [1, 2, 3, 4].map((at) => row('block--block', `b${at}`, { drupal_internal__id: `block_${at}`, dependencies: {} }))
    const site: Site = { types: { 'block--block': blocks }, more: { '/jsonapi/block/block?page%5Boffset%5D=0': { body: { data: [...blocks].reverse().map(({ resource }) => resource) } } } }
    const made = await run(site, limits({ first: 2 }, 'block--block'))
    expect(idsOf(made.resources('block--block'))).toEqual(['b1', 'b2'])
    expect(made.out.join('\n')).not.toContain('in another order')
  })
})

describe('what leads past a limit', () => {
  const NOTE = 'node--note'
  const note = (nid: number, to: string): Row => row(NOTE, `n${nid}`, { drupal_internal__nid: 1000 + nid, title: `Note ${nid}`, status: true, created: nid }, { field_page: { data: { type: PAGE, id: to } } })
  const listOf = (rows: Row[], more: Record<string, unknown> = {}) => ({ body: { data: rows.map(({ resource }) => resource), ...more } })
  const rows = pages(5)
  const [, , , fourth, fifth] = rows as [Row, Row, Row, Row, Row]
  const router = (one: Row) => ({ body: { entity: { uuid: one.resource.id }, jsonapi: { resourceName: PAGE } } })
  const at = (path: string, ask: string): string => `/router/translate-path?path=${encodeURIComponent(path)}${ask}`

  it('stays as a reference, which the report counts', async () => {
    const made = await run(siteOf(rows, { types: { [PAGE]: rows, [NOTE]: [note(1, 'p001'), note(2, 'p005')] } }), limits({ newest: 2 }))
    expect(made.resources(NOTE)!.map(({ relationships }) => (relationships!.field_page!.data as Resource).id)).toEqual(['p001', 'p005'])
    expect(made.report()!.json.outside).toEqual([{ field: 'node--note.field_page', count: 1 }])
  })

  it('is no path that the router is asked for', async () => {
    const alias = (nid: number, path: string): Row => row('path_alias--path_alias', `a${nid}`, { drupal_internal__id: nid, path, alias: `/alias-${nid}` })
    const aliases = [alias(1, '/node/1'), alias(5, '/node/5'), alias(6, '/recipes'), alias(7, '/user/1'), alias(8, '/node/1001')]
    const lookups = ({ lines }: Run): string[] => lines().filter((line) => line.includes('/router/')).map((line) => decodeURIComponent(line.split('path=')[1]!)).sort()
    const types = { [PAGE]: rows, [NOTE]: [note(1, 'p005')], 'path_alias--path_alias': aliases }
    const made = await run(siteOf(rows, { types }), limits({ newest: 1 }))
    expect(lookups(made)).toEqual(['/', '/node', '/node/1001', '/node/5', '/recipes', '/user/1'])
    expect(made.resources('path_alias--path_alias')).toHaveLength(5)
    expect(lookups(await run(siteOf(rows, { types }), ONE))).toContain('/node/1')
  })

  it('is left out of the recorded routes with a count, and no more pages of a view with it are asked for', async () => {
    const view = row('view--view', 'v', { drupal_internal__id: 'pages', dependencies: {}, display: { default: {}, short: {} } })
    const next = '/jsonapi/views/pages/default?page=1'
    const more = {
      '/jsonapi/views/pages/default': listOf([fifth, rows[0]!], { links: { next: { href: next } } }),
      '/jsonapi/views/pages/short': listOf([fifth]),
      '/api/front': listOf([fifth]), '/api/old': listOf([rows[0]!]), [at('/old', '')]: router(rows[0]!),
    }
    const made = await run(siteOf(rows, { types: { [PAGE]: rows, 'view--view': [view] }, more }), { ...limits({ newest: 2 }), routes: ['/api/front', '/api/old', at('/old', '')] })
    const keys = Object.keys(made.recorded())
    expect(keys).toEqual(expect.arrayContaining(['GET /jsonapi/views/pages/short', 'GET /api/front']))
    for (const gone of ['GET /jsonapi/views/pages/default', 'GET /api/old', `GET ${at('/old', '')}`]) expect(keys).not.toContain(gone)
    expect(made.lines()).not.toContain(`GET ${next}`)
    expect(made.out).toContain('Recorded routes left out, as their answers have resources past a limit: 3')
    expect(made.report()!.json.recordings.routesPastLimit).toBe(3)
    expect(made.report()!.markdown).toContain('- Routes left out, as their answers have resources past a limit: 3')
  })

  it('ends the pages of a view at the first one with it', async () => {
    const view = row('view--view', 'v', { drupal_internal__id: 'pages', dependencies: {}, display: { default: {} } })
    const at = (number: number): string => `/jsonapi/views/pages/default${number ? `?page=${number}` : ''}`
    const pageOf = (one: Row, number: number) => listOf([one], { links: { next: { href: at(number + 1) } } })
    const more = { [at(0)]: pageOf(fifth, 0), [at(1)]: pageOf(rows[0]!, 1), [at(2)]: listOf([fourth]) }
    const made = await run(siteOf(rows, { types: { [PAGE]: rows, 'view--view': [view] }, more }), limits({ newest: 2 }))
    expect(made.lines()).toContain(`GET ${at(1)}`)
    expect(made.lines()).not.toContain(`GET ${at(2)}`)
    expect(Object.keys(made.recorded()).filter((key) => key.includes('/views/'))).toEqual([`GET ${at(0)}`])
  })

  const LEFT: Record<string, { status?: number, body: unknown }> = {
    [`${LIST}?filter[title]=Page 1`]: listOf([rows[0]!]),
    [`${LIST}?page[limit]=2&sort=-created`]: listOf([fifth, fourth], { links: { next: { href: `${LIST}?page[offset]=2` } } }),
    [`${LIST}?filter[status]=1&fields=x`]: listOf([fifth], { meta: { count: 5 } }),
    [`${LIST}?page[offset]=3&sort=created`]: listOf([fourth, fifth]),
    [`${LIST}?page[offset]=1&page[limit]=1`]: listOf([], { links: { next: { href: LIST } } }),
    [`${LIST}?filter[title][operator]=CONTAINS`]: listOf([fifth, fourth]),
    [`${LIST}/p001`]: { status: 403, body: { errors: [{ status: '403' }] } },
    [`${LIST}/?page[limit]=1`]: listOf([fifth], { links: { next: { href: `${LIST}?page[offset]=1` } } }),
    [`${LIST}/p001/field_page`]: { status: 200, body: { data: null } },
    '/jsonapi/node/note?filter[field_page.title]=Page 1': listOf([]),
    '/jsonapi/node/note/n2?include=field_page': { status: 200, body: { data: note(2, 'p001').resource, included: [rows[0]!.resource] } },
    [at('/node/1', '')]: { status: 403, body: { message: 'No.' } },
    [at('/alias-1', '')]: { status: 403, body: { message: 'No.' } },
    '/jsonapi/node/note?x=1': listOf([], { meta: { omitted: { links: { help: { href: '/help' }, one: { href: `${LIST}/p001` } } } } }),
  }
  const KEPT: typeof LEFT = {
    [`${LIST}?filter[title]=Page 5`]: listOf([fifth]),
    [`${LIST}?filter[status]=1&sort=-title`]: listOf([fifth, fourth]),
    [`${LIST}?filter[status]=1`]: listOf([fourth, fifth]),
    [`${LIST}/?filter[status]=1`]: listOf([fourth, fifth]),
    [`${LIST}?filter[title]=none`]: listOf([]),
    [`${LIST}/p005`]: { status: 200, body: { data: fifth.resource } },
    [`${LIST}/nowhere`]: { status: 404, body: { errors: [] } },
    '/jsonapi/node/note?filter[field_page.id]=p001': listOf([note(2, 'p001')]),
    [at('/node/5', '')]: router(fifth),
    [at('/node/99', '')]: { status: 404, body: { message: 'No.' } },
  }

  it.each([['a sanitized', false], ['an unsanitized', true]])('is left out of the recorded requests of %s snapshot, with a count', async (_, unsanitized) => {
    const alias = row('path_alias--path_alias', 'a1', { drupal_internal__id: 1, path: '/node/1', alias: '/alias-1' })
    const site = siteOf(rows, { types: { [PAGE]: rows, [NOTE]: [note(1, 'p005'), note(2, 'p001')], 'path_alias--path_alias': [alias] }, more: Object.fromEntries(Object.entries({ ...LEFT, ...KEPT }).map(([path, answer]) => [new URL(path, 'http://a.test').href.slice('http://a.test'.length), answer])) })
    const made = await run(site, limits({ newest: 2 }), { requests: [...Object.keys(LEFT), ...Object.keys(KEPT)], unsanitized })
    expect(made.reads().map(({ request }) => request).sort()).toEqual(Object.keys(KEPT).sort())
    const reason = 'it goes by resources past a limit, which were not read'
    expect(made.out.join('\n')).toMatch(new RegExp(`${Object.keys(LEFT).length}: ${reason}`))
    if (!unsanitized) expect(made.report()!.markdown).toContain(`  - ${Object.keys(LEFT).length}: ${reason}`)
  })
})

describe('a type that is limited in each of several languages', () => {
  const only = (kept: string[]) => ({ limited: { [PAGE]: { limit: { newest: 1 }, order: 'newest', ids: new Set(kept) } }, listed: {}, resources: {} })
  const reading = (langcode: string, kept: string) => ({ langcode, lang: langcode === 'en' ? '' : `/${langcode}`, links: { [PAGE]: { href: `${langcode === 'en' ? '' : `/${langcode}`}${LIST}` } }, ...only([kept]) })
  const isLeft = requestLimits({ languages: { en: reading('en', 'a'), fr: reading('fr', 'b'), es: reading('es', 'c') }, options: { defaultLanguage: 'en' }, recorded: {}, pathOf: (href: string) => href } as unknown as RecordContext)
  const one = (id: string) => ({ status: 200, headers: {}, body: { data: { type: PAGE, id, attributes: {} } } })

  // The mock looks for a resource in the language of the request, and then in the default one.
  it.each([['', 'a', false], ['', 'b', true], ['/fr', 'a', false], ['/fr', 'b', false], ['/fr', 'c', true], ['/es', 'c', false]])('answers under "%s" for %s: left out is %s', (lang, id, left) => {
    expect(isLeft(`${lang}${LIST}/${id}`, one(id))).toBe(left)
    expect(isLeft(`${lang}${LIST}?filter[title]=x`, { ...one(id), body: { data: [one(id).body.data] } })).toBe(left)
  })

  it('keeps what a router says of a resource that any language has', async () => {
    const rows = pages(5)
    const body = (nid: number) => ({ body: { entity: { uuid: `p00${nid}` }, jsonapi: { resourceName: PAGE } } })
    const inSpanish = { body: { data: [rows[3]!.resource], links: { next: { href: `/es${LIST}?page%5Boffset%5D=50` } } } }
    const lookup = `/es/router/translate-path?path=${encodeURIComponent('/es/node/4')}`
    const one = { body: { data: rows[3]!.resource } }
    const made = await run(siteOf(rows, { more: { [`/es${LIST}?${NEWEST}page%5Blimit%5D=50`]: inSpanish, [lookup]: body(4), [`${LIST}/p004`]: one, [`/es${LIST}/p004`]: one } }),
      { languages: { en: '', es: 'es' }, limits: { [PAGE]: { newest: 1 } } }, { requests: [`${LIST}/p004`, `/es${LIST}/p004`, `/es${LIST}/p005`] })
    expect(idsOf(made.resources(PAGE, 'es'))).toEqual(['p004'])
    expect(made.recorded()).toHaveProperty([`GET ${lookup}`])
    expect(made.reads().map(({ request }) => request)).toEqual([`/es${LIST}/p004`, `/es${LIST}/p005`])
  })
})

describe('the report of a limited snapshot', () => {
  it('says how many are kept of each type, and what that does to its lists', async () => {
    const made = await run(siteOf(pages(120)), limits({ newest: 2 }))
    const { json, markdown } = made.report()!
    expect(json.limits).toEqual([{ type: PAGE, rule: 'newest 2', kept: 2 }])
    expect(markdown).toContain('## Limited types')
    expect(markdown).toContain('| `node--page` | newest 2 | the newest first | 2 | more |')
    expect(markdown).toContain('The rest was not read.')
    expect(markdown).toMatch(/Collections of these types in the mock hold fewer resources than the site's/)
  })

  it('has no such section without a limit', async () => {
    expect((await run(siteOf(pages(3)), ONE)).report()!.markdown).not.toContain('## Limited types')
  })
})
