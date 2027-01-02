/** `verify` over limited recordings of a site that answers as Drupal does: the mock itself, with a preset in it. */

import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createDrupal } from 'decoupled-drupal-mock'
import { loadDump } from 'decoupled-drupal-mock/node'
import { afterEach, describe, expect, it } from 'vitest'
import { runOn } from './finished'
import { OFF } from './sanitize-site'
import { closeServers, serve } from './serve'
import { main } from '../src/cli'

afterEach(closeServers)

const preset = loadDump(fileURLToPath(new URL('../../../presets/umami/dump', import.meta.url)))
const ids = (type: string): string[] => preset.resources.en![type]!.map(({ id }) => id)
const LISTS = [
  '/en/jsonapi/node/article',
  '/en/jsonapi/node/article?sort=-created&page[limit]=2',
  '/en/jsonapi/node/article?sort=-created&page[limit]=2&include=field_media_image',
  '/en/jsonapi/node/recipe?sort=title',
  '/es/jsonapi/node/recipe?page[limit]=1',
]
/** Requests that a limited snapshot can still answer, and each resource of the two types. */
const REQUESTS = [
  ...LISTS,
  '/en/jsonapi/taxonomy_term/tags',
  '/en/jsonapi/node/page',
  '/en/jsonapi/node/article?filter[title]=No such title',
  '/en/jsonapi/media/image?filter[name]=No such name',
  ...['node--article', 'node--recipe'].flatMap((type) => ids(type).flatMap((id) => [`/en/jsonapi/${type.replace('--', '/')}/${id}`, `/en/jsonapi/${type.replace('--', '/')}/${id}?include=field_tags`, `/en/jsonapi/${type.replace('--', '/')}?filter[id]=${id}`])),
]

/** Records the preset as a visitor and replays the requests against what was written. */
const record = async (config: Record<string, unknown>) => {
  const drupal = createDrupal(preset)
  const { base, seen } = await serve(({ method, url, headers }) => drupal.handle(method, url, Object.fromEntries(Object.entries(headers).map(([name, value]) => [name, String(value)]))))
  drupal.rebase(base)
  const dir = mkdtempSync(join(tmpdir(), 'limited-'))
  writeFileSync(join(dir, 'requests.txt'), REQUESTS.join('\n'))
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ name: 's', site: base, out: join(dir, 'dump'), languages: { en: 'en', es: 'es' }, defaultLanguage: 'en', drupal: preset.manifest.drupal, files: { mode: 'none' }, requests: join(dir, 'requests.txt'), oracleOut: join(dir, 'oracle'), ...config }))
  const out: string[] = []
  const never = (): never => { throw new Error('called') }
  const code = await main(['record', join(dir, 'config.json')], {}, { stdout: (line) => out.push(line), stderr: (line) => out.push(line), drush: never, crawl: never })
  expect(code, out.join('\n')).toBe(0)
  return { out, seen, verified: await runOn('verify', join(dir, 'dump')) }
}
const LIMITS = { 'node--article': { newest: 3 }, 'node--recipe': { first: 2 } }

describe('verify', () => {
  it.each([['sanitized', {}], ['unsanitized', { sanitize: OFF }]])('passes on a limited snapshot that is %s, with what is past a limit left out', async (_, config) => {
    const { out, verified: { code, out: said } } = await record({ ...config, limits: LIMITS })
    expect(code, said.join('\n')).toBe(0)
    const count = (line: string): number => Number(/\d+$/.exec(said.find((one) => one.startsWith(line))!)![0])
    // What is kept: a list by each id and its two documents, for the five that were read, and some lists.
    expect(count('Recorded requests: ')).toBeGreaterThanOrEqual(15)
    expect(count('Answered as the site did: ')).toBe(count('Recorded requests: '))
    expect(out.join('\n')).toMatch(/\d+: it goes by resources past a limit, which were not read/)
    expect(out.join('\n')).toMatch(/Recorded routes left out, as their answers have resources past a limit: \d+/)
  }, 60_000)

  it('passes on the whole site too, which takes more requests', async () => {
    const [limited, whole] = [await record({ limits: LIMITS }), await record({})]
    expect(whole.verified.code, whole.verified.out.join('\n')).toBe(0)
    expect(limited.seen.length).toBeLessThan(whole.seen.length)
  }, 60_000)
})
