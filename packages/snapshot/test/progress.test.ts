/** What a recording prints of how far it is, on a terminal and without one. */

import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { main } from '../src/cli'
import { printer } from '../src/commands/progress'
import type { Stream } from '../src/commands/progress'
import { row, serveSite } from './sanitize-site'
import type { Row, Site } from './sanitize-site'
import { closeServers } from './serve'

afterEach(closeServers)

const pages = (count: number): Row[] => Array.from({ length: count }, (_, index) => row('node--page', `p${index}`, { drupal_internal__nid: index + 1, title: `planted ${index}`, status: true, path: { alias: `/planted-${index}` } }))
const SITE: Site = {
  types: { 'node--page': pages(70), 'node--note': [], 'menu--menu': [row('menu--menu', 'm', { drupal_internal__id: 'planted-menu' })], 'view--view': [row('view--view', 'v', { drupal_internal__id: 'planted-view', display: { default: {}, short: {} } })] },
  pages: ['node--page'],
}

/** Keeps what is written to a stream. */
const streamOf = (more: Partial<Stream> = {}): Stream & { text: () => string } => {
  const written: string[] = []
  return { write: (text) => written.push(text), text: () => written.join(''), ...more }
}
/** What takes the running line away. */
const CLEAR = '\r\u001B[K'
const NEVER = (): never => { throw new Error('called') }

/** Records a site with what prints to two streams. */
const record = async (site: Site, more: Partial<Stream> = {}, env: Record<string, string> = {}, config: Record<string, unknown> = {}, flags: string[] = []) => {
  const { base } = await serveSite(site)
  const dir = mkdtempSync(join(tmpdir(), 'progress-'))
  writeFileSync(join(dir, 'requests.txt'), '/jsonapi/node/page?planted=1\n/jsonapi/node/note')
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ name: 's', site: base, out: join(dir, 'dump'), languages: { en: '', es: 'es' }, defaultLanguage: 'en', drupal: { core: '11.0.0', modules: {} }, hiddenFields: false, requests: join(dir, 'requests.txt'), routes: ['/planted'], ...config }))
  const [out, err] = [streamOf(), streamOf(more)]
  const code = await main(['record', join(dir, 'config.json'), ...flags], {}, { ...printer(out, err, env), drush: NEVER, crawl: NEVER })
  return { code, out: out.text(), err: err.text() }
}

describe('a recording without a terminal', () => {
  it('prints a line for each type and each family once it is done, on standard error alone', async () => {
    const { code, out, err } = await record(SITE)
    expect(code, out + err).toBe(0)
    const lines = err.split('\n')
    expect(lines).toEqual([
      'en node--page: 70 resources', 'en node--note: 0 resources', 'en menu--menu: 1 resource', 'en view--view: 1 resource',
      'es node--page: 70 resources', 'es node--note: 0 resources', 'es menu--menu: 1 resource', 'es view--view: 1 resource',
      'en router lookups: 142 of 142', 'en menus: 1 of 1', 'en views: 2 of 2',
      'es router lookups: 142 of 142', 'es router lookups in the language: 284 of 284', 'es menus: 1 of 1', 'es views: 2 of 2',
      'routes: 1 of 1', 'requests: 2 of 2', '',
    ])
    expect(out).not.toMatch(/: \d+ of \d+$/m)
    expect(err).not.toContain('planted')
  })

  it.each([['in CI', { isTTY: true }, { CI: 'true' }], ['on a dumb terminal', { isTTY: true }, { TERM: 'dumb' }]])('does the same %s', async (_, stream, env) => {
    const { err } = await record(SITE, stream, env)
    expect(err).toContain('en node--page: 70 resources\n')
    for (const control of ['\r', '\u001B']) expect(err).not.toContain(control)
  })

  it('says how far a limited type was read', async () => {
    expect((await record(SITE, {}, {}, { limits: { 'node--page': { first: 7 } } })).err).toContain('en node--page: 7 resources\n')
  })

  it('prints nothing for a plan, which reads no type', async () => {
    expect((await record(SITE, {}, {}, {}, ['--plan'])).err).toBe('')
  })

  it('tells of the public files', async () => {
    const file = row('file--file', 'f', { uri: { value: 'public://planted.png', url: '/sites/default/files/planted.png' }, filename: 'planted.png' })
    const { err } = await record({ types: { 'file--file': [file] }, more: { '/sites/default/files/planted.png': { body: 'x' } } })
    expect(err).toContain('files: 1 of 1\n')
  })
})

describe('a recording on a terminal', () => {
  it('keeps one line, with the count so far and how many remain', async () => {
    const { out, err } = await record(SITE, { isTTY: true, columns: 80 })
    expect(err).not.toContain('\n')
    const shown = err.split(CLEAR).filter(Boolean)
    expect(shown.slice(0, 2)).toEqual(['en node--page: 50 resources', 'en node--page: 70 resources'])
    expect(shown).toContain('en router lookups: 40 of 142, 102 to go')
    // Nothing is left of it at the end.
    expect(err.endsWith(CLEAR)).toBe(true)
    for (const control of ['\r', '\u001B']) expect(out).not.toContain(control)
  })

  it('takes its line away before another is printed, and cuts it to the width', () => {
    const written: string[] = []
    const both: Stream = { write: (text) => written.push(text), isTTY: true, columns: 21 }
    const { stdout, stderr, progress } = printer(both, both, {})
    stdout('before')
    progress!.type('en', 'node--a-long-name', 5, false)
    stdout('one')
    stderr('two')
    progress!.family('files', 1, 3)
    stderr('three')
    expect(written).toEqual(['before\n', `${CLEAR}en node--a-long-name`, CLEAR, 'one\n', 'two\n', `${CLEAR}files: 1 of 3, 2 to `, CLEAR, 'three\n'])
  })
})
