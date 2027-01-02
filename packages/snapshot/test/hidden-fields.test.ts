/**
 * What a recording learns of the fields a reader cannot see, against a small Drupal over HTTP that answers a filter and a
 * sort as Umami's did. The site's values are all marked, so a test can show that none of them is kept.
 */

import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { afterEach, describe, expect, it } from 'vitest'
import { crawl } from '../src/crawl'
import { baseFieldsOf } from '../src/record/base-fields'
import { createContext } from '../src/record/context'
import type { RecordOptions } from '../src/record/context'
import { recordSite } from '../src/record/index'
import { probeCount } from '../src/record/hidden-fields'
import type { HiddenFields } from '../src/record/hidden-fields'
import { closeServers, lines, serve } from './serve'
import type { Answer, Seen } from './serve'

afterEach(closeServers)

const problem = (status: number, detail: string): Answer => ({ status, body: { errors: [{ status: String(status), detail }] } })
const refusal = (field: string): Answer => problem(403, `The current user is not authorized to filter by the \`${field}\` field, given in the path \`${field}\`.`)
const missing = (field: string): Answer => problem(400, `Invalid nested filtering. The field \`${field}\`, given in the path \`${field}\`, does not exist.`)
const incomplete = (field: string, specifiers: string[]): Answer => problem(400, `Invalid nested filtering. The field \`${field}\`, given in the path \`${field}\` is incomplete, it must end with one of the following specifiers: ${specifiers.map((name) => `\`${name}\``).join(', ')}.`)

type Resources = Array<{ type: string, id: string, attributes: Record<string, unknown> }>
const user = (attributes: Record<string, unknown>): Resources => [{ type: 'user--user', id: 'a', attributes: { display_name: 'REAL', ...attributes } }]

/** What a query asks for, and the path it names. */
interface Asked { kind: 'exact' | 'wide' | 'sort', path: string, value?: string | undefined, admin: boolean }

/** How the site answers a field that no test gives another answer: Drupal's word for one it does not have. */
type Rule = (asked: Asked, rows: Answer) => Answer | undefined

const queryOf = (url: string, admin: boolean): Asked | undefined => {
  const query = new URL(url, 'http://site.test').searchParams
  const wide = query.get('filter[decoupled_drupal_mock][condition][path]')
  if (wide && wide !== 'id') return { kind: 'wide', path: wide, admin }
  const sort = query.get('sort')
  if (sort) return { kind: 'sort', path: sort, admin }
  const [name, value] = [...query].find(([key]) => /^filter\[[^\]]+\]$/.test(key)) ?? []
  return name ? { kind: 'exact', path: name.slice(7, -1), value, admin } : undefined
}

/** Records a site with one type, read as a visitor alone or as an administrator first. */
const recordType = async (type: string, { admin, visitor, rule = () => undefined, refuse }: { admin?: Resources, visitor: Resources, rule?: Rule, refuse?: boolean }, options: Partial<RecordOptions> = {}) => {
  const path = `/jsonapi/${type.replace('--', '/')}`
  const { base, seen } = await serve(({ url, headers }) => {
    if (url === '/jsonapi') return { body: { links: { [type]: { href: path } } } }
    if (!url.startsWith(`${path}?`)) return undefined
    const token = !!headers.authorization
    if (refuse && !token) return problem(403, 'No.')
    const rows = { body: { data: token ? admin : visitor } }
    const asked = queryOf(url, token)
    if (!asked) return rows
    return rule(asked, rows) ?? missing(asked.path)
  })
  const dir = mkdtempSync(join(tmpdir(), 'hidden-'))
  const log: string[] = []
  const given: RecordOptions = { baseUrl: base, out: join(dir, 'dump'), preset: 't', languages: { en: '' }, defaultLanguage: 'en', drupal: { core: '11', profile: 'x', modules: {} }, hiddenFields: true, log: (line) => log.push(line), ...(admin ? { auth: { token: 'given' } } : {}), ...options }
  const context = await createContext(given, { mode: 'read-only' })
  await recordSite(context)
  context.snapshot.finish(() => ({ files: {} }) as never)
  const text = gunzipSync(readFileSync(join(dir, 'dump/filters.json.gz'))).toString('utf8')
  const file = JSON.parse(text) as Record<string, unknown> & { hiddenFields?: HiddenFields }
  return { given, file, text, log, seen, count: probeCount(context.languages, 'en'), hidden: file.hiddenFields?.[type], asked: seen.map(({ url, headers }) => queryOf(url, !!headers.authorization)).filter((found): found is Asked => !!found) }
}

const NONE: Answer = { body: { data: [] } }

describe('the fields a visitor cannot see', () => {
  /** Umami's answers to a visitor: every user is kept out of a filter, and none out of a sort. */
  const guarded: Rule = ({ kind, path }, rows) => {
    if (['mail', 'status'].includes(path)) return refusal(path)
    if (path === 'name') return kind === 'sort' ? rows : NONE
    return undefined
  }

  it('are tried on the base fields of core, where a visitor is the only reader', async () => {
    const { hidden, text } = await recordType('user--user', { visitor: user({}), rule: guarded })
    expect(Object.keys(hidden!)).toEqual(['visitor'])
    expect(hidden!.visitor).toMatchObject({
      mail: { state: 'refused', detail: 'The current user is not authorized to filter by the `mail` field, given in the path `mail`.' },
      name: { state: 'empty', sort: { state: 'allowed' } },
      created: { state: 'missing' },
    })
    // What the visitor sees is probed as before.
    expect(hidden!.visitor).not.toHaveProperty('display_name')
    expect(text).not.toContain('REAL')
  })

  it('are asked for once each, with made-up values, and no more often than the answer needs', async () => {
    const { asked, seen, count } = await recordType('user--user', { visitor: user({}), rule: guarded })
    const of = (path: string) => asked.filter((item) => item.path === path).map(({ kind, value }) => [kind, value])
    expect(of('mail')).toEqual([['exact', 'decoupled_drupal_mock']])
    expect(of('status')).toEqual([['exact', '0']])
    expect(of('name')).toEqual([['exact', 'decoupled_drupal_mock'], ['wide', undefined], ['sort', undefined]])
    const sent = lines(seen).filter((line) => line.includes('/user/user?'))
    expect(new Set(sent).size).toBe(sent.length)
    // Every base field, and two more for `name`.
    const probes = baseFieldsOf('user--user').size + 2
    expect(count).toEqual([`Probes of fields a reader cannot see, among the requests above: ${probes} (${probes} as the visitor), with answers for 1 types.`])
  })

  it('are the ones the administrator saw too, without asking again what the first probe asked', async () => {
    const admin = user({ mail: 'REAL@example.org', field_code: 'REAL', field_size: 4, field_when: '2026-01-02T03:04:05+00:00', langcode: null })
    const { file, hidden, asked, text, log, count } = await recordType('user--user', { admin, visitor: user({}), rule: (query, rows) => {
      if (query.path === 'mail') return query.admin ? NONE : refusal('mail')
      return ['field_code', 'field_size', 'field_when'].includes(query.path) ? (query.kind === 'exact' ? NONE : rows) : undefined
    } })
    expect(file['user--user']).toMatchObject({ refused: ['mail'] })
    expect(hidden!.visitor).toMatchObject({ mail: { state: 'refused' }, field_code: { state: 'allowed', sort: { state: 'allowed' } }, name: { state: 'missing' } })
    // The administrator saw these, so only what core has besides is asked as them.
    expect(hidden!.administrator).not.toHaveProperty('mail')
    expect(hidden!.administrator).toHaveProperty('name')
    expect(asked.filter(({ path, kind, admin: token }) => path === 'field_code' && kind === 'exact' && !token)).toHaveLength(1)
    expect(text).not.toContain('REAL')
    expect(log.join('\n')).toMatch(/cannot say which: user--user field_code \(visitor\), user--user field_size \(visitor\), user--user field_when \(visitor\)/)
    expect(count[0]).toMatch(/\(\d+ as the visitor, \d+ as the administrator\)/)
  })

  it('do not stop at an object with a `toString` of its own, which a JSON field can hold', async () => {
    const { hidden } = await recordType('user--user', { admin: user({ field_json: { toString: 'x' } }), visitor: user({}), rule: ({ path }) => (path === 'field_json' ? NONE : undefined) })
    expect(hidden!.visitor).toMatchObject({ field_json: { state: 'empty' } })
  })

  it('are all of them where a visitor reads no resource of the type, and none where they may not list it', async () => {
    const admin: Resources = [{ type: 'path_alias--path_alias', id: 'a', attributes: { alias: '/REAL' } }]
    const empty = await recordType('path_alias--path_alias', { admin, visitor: [], rule: ({ path }) => (path === 'alias' ? NONE : undefined) })
    expect(empty.hidden!.visitor).toMatchObject({ alias: { state: 'empty', sort: { state: 'empty' } }, path: { state: 'missing' } })
    const refused = await recordType('path_alias--path_alias', { admin, visitor: [], refuse: true })
    expect(Object.keys(refused.hidden!)).toEqual(['administrator'])
  })

  it('are asked for on a type with no resource, which the older keys leave out', async () => {
    const { file } = await recordType('comment--comment', { visitor: [], rule: ({ path }) => (path === 'mail' ? refusal('mail') : undefined) })
    expect(Object.keys(file)).toEqual(['hiddenFields'])
    expect(file.hiddenFields!['comment--comment']!.visitor!.mail).toMatchObject({ state: 'refused' })
  })
})

describe('the other answers', () => {
  it('keep what a path must end with, and what the one below it answers', async () => {
    const { hidden } = await recordType('menu_link_content--menu_link_content', { visitor: [], rule: ({ kind, path }) => {
      if (path === 'link') return incomplete('link', ['uri', 'title'])
      if (path === 'link.uri') return problem(500, 'Invalid specifier \'uri\'')
      if (path === 'revision_user') return kind === 'wide' ? NONE : incomplete('revision_user', ['id', 'meta.drupal_internal__target_id'])
      if (path === 'title') return problem(500, 'Broken.')
      return undefined
    } })
    expect(hidden!.visitor).toMatchObject({
      link: { state: 'incomplete', specifiers: ['uri', 'title'], below: { path: 'link.uri', state: 'failed', detail: 'Invalid specifier \'uri\'' } },
      revision_user: { state: 'incomplete', specifiers: ['id', 'meta.drupal_internal__target_id'], below: { path: 'revision_user', state: 'empty' } },
      title: { state: 'failed', detail: 'Broken.' },
    })
    expect(hidden!.visitor!.revision_user).not.toHaveProperty('below.sort')
  })

  it('are left out and logged when the recording has no word for them', async () => {
    const { hidden, log } = await recordType('file--file', { visitor: [], rule: ({ kind, path }) => {
      if (path === 'filename') return kind === 'exact' ? NONE : problem(500, 'Only a wide one fails.')
      if (path === 'uri') return kind === 'exact' ? incomplete('uri', ['value']) : { status: 404, body: {} }
      if (path === 'filemime') return kind === 'sort' ? { status: 404, body: {} } : NONE
      return path === 'uid' ? { status: 404, body: 'gone' } : undefined
    } })
    expect(hidden!.visitor).not.toHaveProperty('filename')
    expect(hidden!.visitor).not.toHaveProperty('uid')
    expect(hidden!.visitor).toMatchObject({ uri: { state: 'incomplete', specifiers: ['value'] }, filemime: { state: 'empty' } })
    expect(log.filter((line) => line.includes('no word for'))).toEqual(['uid', 'filename'].map((field) => expect.stringContaining(`file--file: a filter by ${field} was answered to the visitor`)))
  })
})

describe('the probe of hidden fields', () => {
  it('asks nothing when it is off, and the file has no key for it', async () => {
    const { file, asked, log } = await recordType('user--user', { visitor: user({}) }, { hiddenFields: false })
    expect(file).not.toHaveProperty('hiddenFields')
    expect(new Set(asked.map(({ path }) => path))).toEqual(new Set(['id.decoupled_drupal_mock', 'display_name']))
    expect(log.join('\n')).not.toContain('cannot see')
  })

  /** The rules a site that may be production is read with. */
  const strict = { stopOn503: true, stopAfterErrors: 3, askOnce: true }

  it('is not stopped by a healthy site that fails at every one of its filters', async () => {
    const { hidden, seen } = await recordType('node--page', { visitor: [], rule: ({ path }) => problem(500, `Broken for ${path}.`) }, { politeness: strict })
    const states = Object.values(hidden!.visitor!).map(({ state }) => state)
    expect(new Set(states)).toEqual(new Set(['failed']))
    // More in a row than the client goes on past anywhere else, and each third one had it check the site.
    expect(states.length).toBeGreaterThan(12)
    expect(lines(seen).filter((line) => line === 'GET /jsonapi').length).toBeGreaterThanOrEqual(Math.floor(states.length / 3))
  })

  it('is not stopped where the fields a reader sees fail as well', async () => {
    const attributes = Object.fromEntries([...'abcdefghijklmn'].map((letter) => [`field_${letter}`, 1]))
    const { file } = await recordType('node--page', { visitor: [{ type: 'node--page', id: 'a', attributes }], rule: ({ path }) => problem(500, `Broken for ${path}.`) }, { politeness: strict })
    expect(Object.keys((file['node--page'] as { failures: object }).failures)).toHaveLength(14)
  })

  it('is stopped by a site that has begun to fail at everything', async () => {
    let troubled = false
    const { base, seen } = await serve(({ url }) => {
      troubled ||= url.includes('filter')
      if (troubled) return problem(500, 'Down.')
      return url === '/jsonapi' ? { body: { links: { 'node--page': { href: '/jsonapi/node/page' } } } } : { body: { data: [] } }
    })
    const context = await createContext({ baseUrl: base, out: join(mkdtempSync(join(tmpdir(), 'hidden-')), 'dump'), preset: 't', languages: { en: '' }, defaultLanguage: 'en', drupal: { core: '11', profile: 'x', modules: {} }, hiddenFields: true, politeness: strict, log: () => undefined }, { mode: 'read-only' })
    await expect(recordSite(context)).rejects.toThrow(/^Stopped by `politeness.stopAfterErrors`: 3 requests in a row failed, the last with 500\. A request that had answered before then failed too/)
    expect(lines(seen).filter((line) => line.includes('filter'))).toHaveLength(3)
  })

  it('counts towards the cap of a run, and tells how far it came', async () => {
    const { given, seen } = await recordType('user--user', { visitor: user({}) }, { hiddenFields: false })
    seen.length = 0
    const context = await createContext({ ...given, hiddenFields: true, politeness: { maxRequests: 12 } }, { mode: 'read-only' })
    await expect(recordSite(context)).rejects.toThrow('Stopped by `politeness.maxRequests`')
    expect(seen).toHaveLength(12)
    expect(probeCount(context.languages, 'en')[0]).toMatch(/among the requests above: \d+ \(/)
  })

  it('leaves out a type in `skipTypes`, also as what a relationship leads to', async () => {
    const author = { data: { type: 'user--user', id: 'ann' } }
    const page = { type: 'node--page', id: 'a', attributes: { title: 'a' }, relationships: { uid: author } } as unknown as Resources[number]
    const { base, seen } = await serve(({ url }) => {
      if (url === '/jsonapi') return { body: { links: { 'node--page': { href: '/jsonapi/node/page' }, 'user--user': { href: '/jsonapi/user/user' } } } }
      const asked = queryOf(url, false)
      if (!asked) return { body: { data: url.startsWith('/jsonapi/node/page') ? [page] : [] } }
      return asked.path === 'revision_uid' && asked.kind === 'exact' ? incomplete('revision_uid', ['id', 'meta.drupal_internal__target_id']) : NONE
    })
    const context = await createContext({ baseUrl: base, out: join(mkdtempSync(join(tmpdir(), 'hidden-')), 'dump'), preset: 't', languages: { en: '' }, defaultLanguage: 'en', drupal: { core: '11', profile: 'x', modules: {} }, hiddenFields: true, skipTypes: ['user--user'], log: () => undefined }, { mode: 'read-only' })
    await recordSite(context)
    expect(Object.keys(context.languages.en!.hidden.types)).toEqual(['node--page'])
    expect(lines(seen).filter((line) => line.includes('/user/user'))).toEqual([])
    // Whether a relationship has a value is asked of the node alone, and nothing of the user it leads to.
    const paths = seen.map(({ url }) => queryOf(url, false)?.path ?? '')
    expect(paths).toContain('revision_uid')
    expect(paths.filter((path) => /^(revision_)?uid\./.test(path))).toEqual([])
  })

  it('asks nothing in a build of a preset, whatever its options say', async () => {
    const { given, seen } = await recordType('user--user', { visitor: user({}) }, { hiddenFields: false })
    const before: Seen[] = seen.splice(0)
    await crawl({ ...given, hiddenFields: true })
    expect(lines(seen)).toEqual(lines(before))
  })

  it('has no base fields for a type that core does not have, or for configuration', async () => {
    expect([baseFieldsOf('commerce_product--default').size, baseFieldsOf('constructor--x').size]).toEqual([0, 0])
    const { file, count } = await recordType('menu--menu', { visitor: [] })
    expect(file).toEqual({})
    expect(count).toEqual([])
  })
})
