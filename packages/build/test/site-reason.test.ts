/** What a run says of a collection that the site refuses, and the types that no site can list. */

import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { main } from '../src/cli'
import { crawl } from '../src/crawl'
import { reasonOf } from '../src/record/site-reason'
import { closeServers, serve } from './serve'
import type { Answer } from './serve'

afterEach(closeServers)

const never = (): never => { throw new Error('called') }
const failure = (detail: string): Answer => ({ status: 500, body: { errors: [{ status: '500', detail }, { detail: 'The second error.' }] } })
const canvas = ['staged_config_update--staged_config_update', 'staged_language_config_override--staged_language_config_override']
const account = { type: 'user--user', id: 'ann', attributes: { drupal_internal__uid: 3, name: 'Ann Planter', mail: 'ann@planter-mail.io' } }
const page = { type: 'node--page', id: 'a', attributes: { title: 'A page', status: true }, relationships: { uid: { data: { type: 'user--user', id: 'ann' } } } }

/** A site with the given types beside its pages and accounts. */
const siteWith = (types: string[], answers: Record<string, Answer> = {}) => serve(({ url }) => {
  const path = url.split('?')[0]!
  if (url === '/jsonapi') return { body: { links: Object.fromEntries(['node--page', ...types, 'user--user'].map((type) => [type, { href: `/jsonapi/${type.replace('--', '/')}` }])) } }
  if (answers[path]) return answers[path]
  // Content refuses a filter below its id, and configuration answers one.
  if (url.includes('id.decoupled_drupal_mock')) return { status: 400, body: { errors: [{ detail: 'Invalid nested filtering.' }] } }
  if (path === '/jsonapi/node/page') return { body: { data: [page] } }
  if (path === '/jsonapi/user/user') return { body: { data: [account] } }
  return path === '/jsonapi/user/user/ann' ? { body: { data: account } } : undefined
})

const config = { name: 'p', languages: { en: '' }, defaultLanguage: 'en', drupal: { core: '11.0.0', profile: 'minimal', modules: {} }, politeness: { askOnce: true } }

const run = async (site: string, more: Record<string, unknown> = {}, flags: string[] = []) => {
  const dir = mkdtempSync(join(tmpdir(), 'reason-'))
  const out: string[] = []
  const err: string[] = []
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ ...config, out: join(dir, 'dump'), baseUrl: site, ...more }))
  const code = await main(['record', join(dir, 'config.json'), ...flags], {}, { stdout: (line) => out.push(line), stderr: (line) => err.push(line), sleep: async () => undefined, drush: never, crawl: never })
  return { code, out, err, dir }
}

const author = (baseUrl: string, log: (line: string) => void = () => undefined): Promise<unknown> => crawl({ ...config, baseUrl, out: join(mkdtempSync(join(tmpdir(), 'reason-')), 'dump'), preset: 't', log, politeness: {} })

describe('the reason a site gives', () => {
  it('is printed with the type that it left out', async () => {
    const { base } = await siteWith(['thing--thing'], { '/jsonapi/thing/thing': failure('Cannot query thing entities.') })
    const { code, out } = await run(base)
    expect(code).toBe(0)
    expect(out).toContain('  thing--thing: 500 in en. The site says: Cannot query thing entities.')
  })

  it('is printed without the names that the snapshot replaces', async () => {
    const { base } = await siteWith(['thing--thing'], { '/jsonapi/thing/thing': failure('Ann Planter has no thing. Ask ann@planter-mail.io about /var/www/html/web/modules/thing.php.') })
    const { code, out } = await run(base)
    expect(code).toBe(0)
    expect(out).toContain('  thing--thing: 500 in en. The site says: user-3 has no thing. Ask <address> about <path>.')
    expect(out.join('\n')).not.toMatch(/Planter|planter|var\/www/)
  })

  it('is in the error that stops a build, with the way on', async () => {
    const { base } = await siteWith(['thing--thing'], { '/jsonapi/thing/thing': failure('Cannot query thing entities.') })
    await expect(author(base)).rejects.toThrow('GET /jsonapi/thing/thing?page%5Blimit%5D=50 answered 500: the build would hold part of /jsonapi/thing/thing. The site says: Cannot query thing entities. Name the type in `skipTypes` to leave it out.')
  })

  it.each([
    ['a path of a file', 'Failed to open /var/www/html/web/a.php on line 3', 'Failed to open <path> on line 3'],
    ['a path of Windows', 'Failed to open C:\\sites\\web\\a.php now', 'Failed to open <path> now'],
    ['a stream', 'No file at private://ann.pdf here', 'No file at <path> here'],
    ['an address', 'Ann.Planter@planter-mail.io is taken', '<address> is taken'],
    ['a query and its values', 'SQLSTATE[42S22]: Unknown column: SELECT * FROM {users} WHERE name = :a; Array ( [:a] => Ann )', 'SQLSTATE[42S22]: Unknown column'],
    ['more than one line', 'One\n  two', 'One two'],
  ])('is without %s', (_, detail, printed) => {
    expect(reasonOf({ errors: [{ detail }] })).toBe(printed)
  })

  it('is cut where it is long, and is none where the site gives none', () => {
    expect(reasonOf({ errors: [{ detail: 'word '.repeat(100) }] })).toMatch(/^(word ){39}word…$/)
    for (const body of ['<h1>Error</h1>', null, {}, { errors: [] }, { errors: [{ status: '500' }] }]) expect(reasonOf(body)).toBeUndefined()
  })
})

describe('the types that Drupal Canvas lets nobody list', () => {
  const refuses = Object.fromEntries(canvas.map((type) => [`/jsonapi/${type.replace('--', '/')}`, failure('Cannot query these entities.')]))
  const lines = canvas.map((type) => `  ${type}: skipped, as Drupal Canvas refuses every query of it`)

  it('are not asked for by a recording, which says so', async () => {
    const { base, seen } = await siteWith(canvas, refuses)
    const { code, out, dir } = await run(base)
    expect(code).toBe(0)
    expect(seen.filter(({ url }) => url.includes('/staged_'))).toEqual([])
    expect(out).toEqual(expect.arrayContaining(lines))
    expect(out.join('\n')).not.toContain('Collections the site failed to answer')
    expect(readFileSync(join(dir, 'dump.report/report.md'), 'utf8')).toMatch(/staged_config_update--staged_config_update.*Drupal Canvas refuses every query of it/)
  })

  it('do not stop the build of a preset', async () => {
    const { base, seen } = await siteWith(canvas, refuses)
    const log: string[] = []
    await author(base, (line) => log.push(line))
    expect(seen.filter(({ url }) => url.includes('/staged_'))).toEqual([])
    expect(log).toEqual(expect.arrayContaining(lines))
  })

  it('are named in the plan', async () => {
    const { base } = await siteWith(canvas, refuses)
    const { out } = await run(base, {}, ['--plan'])
    expect(out).toContain(`  ${canvas[0]}: drop, Drupal Canvas refuses every query of it`)
  })

  it('are not spoken of where the site has none', async () => {
    const { base } = await siteWith([])
    const { out } = await run(base)
    expect(out.join('\n')).not.toContain('staged_')
  })
})
