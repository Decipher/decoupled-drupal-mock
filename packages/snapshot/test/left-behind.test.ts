import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { crawl } from '../src/crawl'
import { closeServers, lines, serve } from './serve'
import type { Answer } from './serve'

afterEach(closeServers)

const page = (count: number, next?: string, omitted = 0): Answer => ({ body: {
  data: Array.from({ length: count }, (_, index) => ({ type: 'node--a', id: `${next ? 'first' : 'last'}-${index}`, attributes: {} })),
  links: next ? { next: { href: next } } : {},
  ...(omitted ? { meta: { omitted: { links: { help: { href: 'h' }, ...Object.fromEntries(Array.from({ length: omitted }, (_, index) => [`item--${index}`, { href: `/x/omitted-${index}` }])) } } } } : {}),
} })
const START = '/jsonapi/node/a?page%5Blimit%5D=50'
const SECOND = '/jsonapi/node/a?page%5Boffset%5D=50'
const WRITES = [{ name: 'create', as: 'anonymous', steps: [{ method: 'POST', path: '/write' }] }]

/**
 * Builds a site with one type, whose pages change once a script has written.
 *
 * @param before - The answer to each page before the write.
 * @param after - The answers that differ after it.
 * @param writes - The scripts.
 */
const build = async (before: Record<string, Answer>, after: Record<string, Answer>, writes = WRITES) => {
  let written = false
  const { base, seen } = await serve(({ method, url }) => {
    if (method === 'POST') { written = true; return { status: 200, body: {} } }
    if (url === '/jsonapi') return { body: { links: { 'node--a': { href: '/jsonapi/node/a' } } } }
    return (written ? after[url] : undefined) ?? before[url]
  })
  const log: string[] = []
  const out = join(mkdtempSync(join(tmpdir(), 'left-')), 'dump')
  await crawl({ baseUrl: base, out, preset: 't', languages: { en: '' }, defaultLanguage: 'en', drupal: { core: '11', profile: 'x', modules: {} }, log: (line) => log.push(line), writes })
  const sent = lines(seen)
  return { log, after: sent.slice(sent.indexOf('POST /write') + 1) }
}
const CHANGED = 'The write scripts left these types changed. Restore the database before the site is recorded again:'

describe('what the write scripts leave behind', () => {
  it('is counted with one request for each type, after everything else', async () => {
    const { log, after } = await build({ [START]: page(50, SECOND), [SECOND]: page(3) }, { [SECOND]: page(5) })
    expect(after).toEqual([`GET ${SECOND}`])
    expect(log.slice(-2)).toEqual([CHANGED, '  node--a: 2 added'])
  })

  it.each([
    ['1 gone', { [START]: page(3) }, { [START]: page(2) }],
    ['1 added', { [START]: page(3) }, { [START]: page(3, undefined, 1) }],
    ['1 or more added', { [START]: page(50) }, { [START]: page(50, SECOND) }],
    ['3 or more gone', { [START]: page(50, SECOND), [SECOND]: page(3) }, { [SECOND]: page(0) }],
    ['3 gone', { [START]: page(3) }, { [START]: page(0) }],
    ['could not be counted again: 500', { [START]: page(3) }, { [START]: { status: 500, body: {} } }],
  ])('is named by type: %s', async (change, before, after) => {
    expect((await build(before, after)).log.slice(-2)).toEqual([CHANGED, `  node--a: ${change}`])
  })

  it('is said to be nothing when each count is as it was', async () => {
    expect((await build({ [START]: page(3) }, {})).log.at(-1)).toBe('The write scripts left no type with more or fewer resources.')
  })

  it('names a type read by id, whose last page would not show a change', async () => {
    const refused = { status: 500, body: { errors: [{ detail: 'array_slice(): Argument #2 ($offset) must be of type int, string given' }] } }
    const byId = '/jsonapi/node/a?sort=id&page%5Blimit%5D=50'
    const past = `${byId}&filter%5Bafter%5D%5Bcondition%5D%5Bpath%5D=id&filter%5Bafter%5D%5Bcondition%5D%5Boperator%5D=%3E&filter%5Bafter%5D%5Bcondition%5D%5Bvalue%5D=last-2`
    const { log, after } = await build({ [START]: page(50, SECOND), [SECOND]: refused, [byId]: page(3), [past]: page(0) }, {})
    expect(after).toEqual([])
    expect(log.at(-1)).toBe('  not counted, as they are read by id: node--a')
  })

  it('does not fail a build that is finished when the site cannot be asked', async () => {
    const { log } = await build({ [START]: page(3) }, { [START]: { headers: { 'content-type': 'application/json' }, body: '{' } })
    expect(log.at(-1)).toMatch(/^The types could not be counted again after the write scripts: GET \/jsonapi\/node\/a answered/)
  })

  it('is not asked for by a build with no scripts', async () => {
    const { log } = await build({ [START]: page(3) }, {}, [])
    expect(log.join()).not.toMatch(/write scripts/)
  })
})
