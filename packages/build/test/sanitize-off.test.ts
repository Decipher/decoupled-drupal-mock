/** The setting that turns sanitizing off, in `record`, in `author` and in the snapshot it leaves. */

import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Manifest } from 'decoupled-drupal-mock'
import { loadDump } from 'decoupled-drupal-mock/node'
import { afterEach, describe, expect, it } from 'vitest'
import { main } from '../src/cli'
import type { Io } from '../src/cli'
import type { CrawlOptions } from '../src/crawl'
import { OFF, recordSiteOf, resource, row } from './sanitize-site'
import type { Site } from './sanitize-site'
import { closeServers } from './serve'

afterEach(closeServers)

const SETTING = '"sanitize": { "profile": "off", "acknowledge": "unsanitized" }'
const WARNING = 'Nothing is sanitized: the snapshot is a full copy of what the reader could read.'
const by = { uid: { data: { type: 'user--user', id: 'sam', meta: { drupal_internal__target_id: 7 } } } }
const sam = resource('user--user', 'sam', { drupal_internal__uid: 7, name: 'Sam Planted', mail: 'sam@planted.test', preferred_langcode: 'en' })
const site: Site = { types: { 'node--page': [row('node--page', 'a', { drupal_internal__nid: 1, title: 'By Sam Planted' }, by)], 'user--user': [{ resource: sam }], 'acme--log': [{ ...row('acme--log', '1'), visitor: 'none' }] } }

describe('a config that turns sanitizing off by name', () => {
  it('has `record` warn, say so in the manifest and write what it read', async () => {
    const { code, out, manifest, resources, report, folder } = await recordSiteOf(site, { sanitize: OFF })
    expect(code, out.join('\n')).toBe(0)
    expect(out[0]).toBe(WARNING)
    expect(out.join('\n')).not.toMatch(/Personal values are replaced|anonymise/)
    expect(manifest()).toMatchObject({ snapshot: { sanitize: { sanitized: false, profile: 'off' } } })
    expect(resources('user--user')).toEqual([sam])
    expect(resources('acme--log')).toHaveLength(1)
    expect(report()).toBeUndefined()
    // The engine reads it as any other.
    expect(loadDump(join(folder, 'dump')).manifest.preset).toBe('s')
  })

  it('is said by `check` too, which finds what was left', async () => {
    const { folder } = await recordSiteOf(site, { sanitize: OFF })
    const out: string[] = []
    const never = (): never => { throw new Error('called') }
    expect(await main(['check', join(folder, 'dump')], {}, { stdout: (line) => out.push(line), stderr: (line) => out.push(line), drush: never, crawl: never })).toBe(0)
    expect(out[0]).toBe('This snapshot was recorded with sanitizing off, so it is a full copy of what its reader could read.')
    expect(out).toContain('  resources/en/user--user.json.gz user--user.mail: 1')
  })

  it('is not what a config without it gets', async () => {
    const { out, everything, manifest } = await recordSiteOf(site)
    expect(out).not.toContain(WARNING)
    expect(everything()).not.toMatch(/planted/i)
    expect(manifest()).toMatchObject({ snapshot: { sanitize: { sanitized: true, profile: 'default' } } })
  })
})

describe('a config that turns it off in another way', () => {
  it.each([
    [false], [{ profile: 'off' }], [{ acknowledge: 'unsanitized' }], [{ profile: 'off', acknowledge: 'yes' }], [{ profile: 'none', acknowledge: 'unsanitized' }],
    [{ ...OFF, types: { 'node--page': 'drop' } }], [{ profile: '${PROFILE}', acknowledge: 'unsanitized' }],
  ])('is refused before a request is sent, with the setting to use: %j', async (sanitize) => {
    const { code, out, seen } = await recordSiteOf(site, { sanitize })
    expect(code).toBe(1)
    expect(out).toEqual([expect.stringContaining(SETTING)])
    expect(seen).toEqual([])
  })
})

describe('the author command', () => {
  /** Runs `author` with a crawl that only keeps its options. */
  const author = async (more: Record<string, unknown>) => {
    const file = join(mkdtempSync(join(tmpdir(), 'author-')), 'build.json')
    writeFileSync(file, JSON.stringify({ baseUrl: 'http://site.test', out: '/out', name: 'p', languages: { en: '' }, defaultLanguage: 'en', drupal: { core: '11.0.0', profile: 'minimal', modules: {} }, ...more }))
    const out: string[] = []
    const err: string[] = []
    const crawled: CrawlOptions[] = []
    const crawl: Io['crawl'] = async (options) => {
      crawled.push(options)
      return { preset: options.preset, drupal: options.drupal, files: {} } as unknown as Manifest
    }
    const code = await main(['author', file], {}, { stdout: (line) => out.push(line), stderr: (line) => err.push(line), drush: () => { throw new Error('called') }, crawl })
    return { code, out, err, crawled }
  }

  it('takes the setting, which says what it does anyway, and crawls as it does without', async () => {
    const plain = await author({})
    const off = await author({ sanitize: OFF })
    expect(off.code).toBe(0)
    expect(off.out).toEqual(plain.out)
    const known = ({ log: _log, ...options }: CrawlOptions) => options
    expect(off.crawled.map(known)).toEqual(plain.crawled.map(known))
  })

  it('refuses rules, which it would ignore, and half of the setting', async () => {
    const refusal = `The config has \`sanitize\`, and \`author\` keeps everything it reads. The \`record\` command sanitizes. All that \`author\` takes is ${SETTING}, which says so.`
    for (const sanitize of [{}, { users: { keep: 'all' } }]) expect(await author({ sanitize })).toMatchObject({ code: 1, err: [refusal], crawled: [] })
    for (const sanitize of [false, { profile: 'off' }]) expect(await author({ sanitize })).toMatchObject({ code: 1, err: [expect.stringContaining(SETTING)], crawled: [] })
  })
})
