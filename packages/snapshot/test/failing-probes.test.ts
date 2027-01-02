/** The filters that a recording does not try, as one like them failed. The small site fails as the presets' sites did. */

import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { afterEach, describe, expect, it } from 'vitest'
import type { Resource, TypeFilters } from 'decoupled-drupal-mock'
import { crawl } from '../src/crawl'
import { createContext } from '../src/record/context'
import type { RecordOptions } from '../src/record/context'
import type { HiddenFields } from '../src/record/hidden-fields'
import { recordSite } from '../src/record/index'
import { closeServers, serve } from './serve'
import type { Answer } from './serve'

afterEach(closeServers)

const NO_STORAGE = 'Call to a member function isMultiple() on null'
const NO_LIST = 'mb_strtolower(): Argument #1 ($string) must be of type string, array given'
const problem = (status: number, detail: string): Answer => ({ status, body: { errors: [{ status: String(status), detail }] } })
const incomplete = (specifiers: string[]): Answer => problem(400, `Invalid nested filtering. The field is incomplete, it must end with one of the following specifiers: ${specifiers.map((name) => `\`${name}\``).join(', ')}.`)

/** The path that a query filters by, however it is written. */
const pathOf = (url: string): string | undefined => {
  const query = new URL(url, 'http://site.test').searchParams
  return query.get('filter[decoupled_drupal_mock][condition][path]') ?? [...query.keys()].flatMap((key) => /^filter\[([^\]]+)\]$/.exec(key)?.[1] ?? [])[0] ?? query.get('sort') ?? undefined
}

/** The specifiers and the failures of the site, by the end of a path. Any other filter gets an empty list. */
interface Site { types: Record<string, Resource[]>, ends?: Record<string, string[]>, fails?: Record<string, string>, configs?: string[] }

const record = async ({ types, ends = {}, fails = {}, configs = [] }: Site, options: Partial<RecordOptions> = {}, author = false) => {
  const failed: string[] = []
  const { base } = await serve(({ url }) => {
    if (url === '/jsonapi') return { body: { links: Object.fromEntries(Object.keys(types).map((type) => [type, { href: `/jsonapi/${type.replace('--', '/')}` }])) } }
    const type = /^\/jsonapi\/([^/]+)\/([^/?]+)\?/.exec(url)?.slice(1).join('--') ?? ''
    if (!types[type]) return undefined
    const path = pathOf(url)
    if (!path) return { body: { data: types[type] } }
    if (path === 'id.decoupled_drupal_mock') return configs.includes(type) ? { body: { data: [] } } : problem(400, 'Invalid.')
    const detail = fails[`${type} ${path}`] ?? fails[path]
    if (detail !== undefined) {
      failed.push(`${type} ${path}`)
      return problem(500, detail)
    }
    return ends[path] ? incomplete(ends[path]) : { body: { data: [] } }
  })
  const log: string[] = []
  const out = join(mkdtempSync(join(tmpdir(), 'failing-')), 'dump')
  const given: RecordOptions = { baseUrl: base, out, preset: 't', languages: { en: '' }, defaultLanguage: 'en', drupal: { core: '11', profile: 'x', modules: {} }, log: (line) => log.push(line), ...options }
  let lines: string[] = []
  if (author) await crawl(given)
  else {
    const context = await createContext(given, { mode: 'read-only' })
    await recordSite(context)
    context.snapshot.finish(() => ({ files: {} }) as never)
    lines = context.failing!.lines()
  }
  const { hiddenFields, ...filters } = JSON.parse(gunzipSync(readFileSync(join(out, 'filters.json.gz'))).toString('utf8')) as Record<string, TypeFilters> & { hiddenFields?: HiddenFields }
  return { failed, log, lines, filters: filters as Record<string, TypeFilters>, hidden: hiddenFields as HiddenFields | undefined }
}

const one = (type: string, attributes: Record<string, unknown>): Resource => ({ type, id: `${type}-1`, attributes })
const path = { alias: '/a', pid: 1, langcode: 'en' }
const text = { value: 'a', format: 'b', processed: 'c' }
const site: Site = {
  types: {
    'node--page': [one('node--page', { path, body: text, field_link: { uri: 'a' }, title: 'a' })],
    'node--news': [one('node--news', { path, field_intro: text })],
    'media--image': [one('media--image', { path })],
    'block--block': [one('block--block', { dependencies: {}, settings: { a: 1 }, label: 'a' })],
    'view--view': [one('view--view', { dependencies: {}, display: { a: 1 }, label: 'a' })],
  },
  configs: ['block--block', 'view--view'],
  ends: { path: ['alias', 'pid', 'langcode'], body: ['value', 'format', 'processed'], field_intro: ['value', 'format', 'processed'], field_link: ['uri'] },
  fails: {
    'path.alias': NO_STORAGE, 'path.pid': NO_STORAGE, 'path.langcode': NO_STORAGE, 'body.processed': "Invalid specifier 'processed'", 'field_intro.processed': "Invalid specifier 'processed'",
    dependencies: NO_LIST, settings: NO_LIST, display: NO_LIST,
  },
}
const PATHS = { 'path.alias': NO_STORAGE, 'path.pid': NO_STORAGE, 'path.langcode': NO_STORAGE }

describe('the filters that fail for a reason that is known', () => {
  it('are sent once in a run, and what the site said is recorded for each one like it', async () => {
    const { failed, filters, lines } = await record(site)
    expect(failed).toEqual(['node--page path.alias', 'node--page body.processed', 'block--block dependencies'])
    expect(filters).toMatchObject({
      'node--page': { failures: { ...PATHS, 'body.processed': "Invalid specifier 'processed'" }, specifiers: { path: ['alias', 'pid', 'langcode'], field_link: ['uri'] } },
      'node--news': { failures: { ...PATHS, 'field_intro.processed': "Invalid specifier 'processed'" } },
      'media--image': { failures: PATHS },
      'block--block': { config: true, failures: { dependencies: NO_LIST, settings: NO_LIST } },
    })
    // Not each type of configuration fails, so nothing is recorded for one that was not asked.
    expect(filters['view--view']).toEqual({ config: true })
    expect(lines).toEqual(['Filters that the site failed to answer, which it can have logged as errors: 3. Not tried, as others like them failed: 12'])
  })

  it('are all sent in a build of a preset', async () => {
    const { failed, filters } = await record(site, {}, true)
    expect(failed).toHaveLength(15)
    expect(filters['view--view']).toEqual({ config: true, failures: { dependencies: NO_LIST, display: NO_LIST } })
  })

  it('are sent on each type of a site that does not fail at them', async () => {
    const { lines, filters } = await record({ ...site, fails: {} })
    expect(lines).toEqual([])
    expect(filters['node--page']).not.toHaveProperty('failures')
  })

  it('have the name of their own field in what is recorded', async () => {
    const { filters } = await record({ ...site, fails: { 'body.processed': "'body' not found" } })
    expect(filters['node--news']!.failures).toEqual({ 'field_intro.processed': "'field_intro' not found" })
  })

  it('are not sent for the fields that a reader cannot see either', async () => {
    const ends = { ...site.ends, link: ['resolvable_uri', 'uri'], parent: ['one', 'two'] }
    const types = { 'node--page': site.types['node--page']!, 'menu_link_content--a': [one('menu_link_content--a', { title: 'a' })], 'menu_link_content--b': [one('menu_link_content--b', { title: 'a' })] }
    const { failed, hidden } = await record({ types, ends, fails: { ...PATHS, 'link.resolvable_uri': 'Invalid.', 'parent.one': NO_STORAGE, description: 'No.' } }, { hiddenFields: true })
    expect(failed).toEqual(['node--page path.alias', 'menu_link_content--a description', 'menu_link_content--a link.resolvable_uri', 'menu_link_content--a parent.one'])
    const learned = { description: { state: 'failed', detail: 'No.' }, link: { state: 'incomplete', specifiers: ends.link, below: { path: 'link.resolvable_uri', state: 'failed', detail: 'Invalid.' } }, parent: { state: 'incomplete', below: { path: 'parent.one', state: 'failed', detail: NO_STORAGE } } }
    expect(hidden!['menu_link_content--a']!.visitor).toMatchObject(learned)
    expect(hidden!['menu_link_content--b']!.visitor).toMatchObject(learned)
  })
})

describe('the filters of a type that fail for a reason nobody knows', () => {
  const names = ['a', 'b', 'c', 'd', 'e'].map((letter) => `field_${letter}`)
  const attributes = { ...Object.fromEntries(names.map((name) => [name, 1])), field_text: text }
  const broken: Site = {
    types: { 'acme--one': [one('acme--one', attributes)], 'acme--two': [one('acme--two', attributes)], 'other--one': [one('other--one', attributes)] },
    ends: { field_text: ['value'] },
    fails: Object.fromEntries([...names, 'field_text.value'].map((name) => [name, `Column '${name}' has no 5`])),
  }

  it('stop after three, and only what a path must end with is still asked for', async () => {
    const { failed, log, filters, lines } = await record(broken)
    expect(failed.filter((line) => line.startsWith('acme--one'))).toEqual(['acme--one field_a', 'acme--one field_b', 'acme--one field_c'])
    expect(filters['acme--one']).toEqual({ failures: { field_a: "Column 'field_a' has no 5", field_b: "Column 'field_b' has no 5", field_c: "Column 'field_c' has no 5" }, specifiers: { field_text: ['value'] } })
    expect(log).toContain('  acme--one: 3 filters failed in one way, so no more that can fail are tried on it')
    // The three are known on the next type of the entity, which fails at three others.
    expect(failed.filter((line) => line.startsWith('acme--two'))).toEqual(['acme--two field_d', 'acme--two field_e', 'acme--two field_text.value'])
    expect(Object.keys(filters['acme--two']!.failures!).sort()).toEqual([...names, 'field_text.value'])
    expect(failed.filter((line) => line.startsWith('other--one'))).toHaveLength(3)
    expect(lines[0]).toMatch(/errors: 9\./)
  })

  it('stop for the fields that a reader cannot see too', async () => {
    const fails = Object.fromEntries(['langcode', 'uid', 'filename', 'uri', 'filemime', 'status', 'created', 'changed', 'filesize', 'drupal_internal__fid'].map((name) => [name, 'Broken.']))
    const { failed, hidden, log } = await record({ types: { 'file--file': [] }, fails }, { hiddenFields: true })
    expect(failed).toHaveLength(3)
    expect(Object.keys(hidden!['file--file']!.visitor!)).toHaveLength(3)
    expect(log.join('\n')).not.toContain('no word for')
  })
})
