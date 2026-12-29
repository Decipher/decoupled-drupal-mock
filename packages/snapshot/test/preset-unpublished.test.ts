/** A build of a preset from a site with unpublished content: it warns, and records what it recorded before it did. */

import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import type { Manifest } from 'decoupled-drupal-mock'
import { afterEach, describe, expect, it } from 'vitest'
import { crawl } from '../src/crawl'
import { closeServers, lines, serve } from './serve'

afterEach(closeServers)

const of = (type: string, id: string, attributes: Record<string, unknown>) => ({ type, id, attributes })
const published: Record<string, object[]> = {
  'node--page': [of('node--page', 'a', { drupal_internal__nid: 1, status: true, langcode: 'en' })],
  'user--user': [of('user--user', 'left', { drupal_internal__uid: 4, status: false })],
  'block--block': [of('block--block', 'off', { status: false, dependencies: {} })],
}
const drafts: Record<string, object[]> = {
  'node--page': [of('node--page', 'b', { drupal_internal__nid: 2, status: false, langcode: 'en' })],
  'comment--comment': [of('comment--comment', 'c', { status: false })],
}

const build = async (hidden: Record<string, object[]>) => {
  const types = Object.keys({ ...published, ...hidden })
  const { base, seen } = await serve(({ url, headers }) => {
    const [path, query = ''] = url.split('?') as [string, string?]
    if (path === '/jsonapi') return { headers: { 'cache-control': 'max-age=60, public' }, body: { links: Object.fromEntries(types.map((type) => [type, { href: `/jsonapi/${type.replace('--', '/')}` }])) } }
    const [, entity, bundle, id] = /^\/jsonapi\/([^/]+)\/([^/]+)(?:\/([^/]+))?$/.exec(path) ?? []
    const type = `${entity}--${bundle}`
    if (!types.includes(type)) return undefined
    if (id) return { status: 403, body: { errors: [{ status: '403', detail: 'The current user is not allowed to GET the selected resource.' }] } }
    // Content refuses a filter that goes deeper than its fields do, and configuration takes one.
    if (query.includes('id.decoupled_drupal_mock') && type !== 'block--block') return { status: 400, body: { errors: [{ status: '400', detail: 'Invalid nested filtering.' }] } }
    if (query.includes('filter')) return { body: { data: [] } }
    return { body: { data: [...published[type] ?? [], ...(headers.authorization ? hidden[type] ?? [] : [])] } }
  })
  const out = join(mkdtempSync(join(tmpdir(), 'preset-')), 'dump')
  const log: string[] = []
  const manifest = await crawl({ baseUrl: base, out, preset: 'p', languages: { en: '' }, defaultLanguage: 'en', drupal: { core: '11.5.1', profile: 'minimal', modules: { group: '3.0.0', content_moderation: '1.0.0' } }, auth: { token: 'given' }, log: (line) => log.push(line) })
  const read = (file: string): string => (file.endsWith('.gz') ? gunzipSync(readFileSync(join(out, file))) : readFileSync(join(out, file))).toString('utf8')
  const { built: _built, files, ...rest } = manifest as Manifest & { snapshot?: unknown }
  const written = Object.keys(files).sort().map((file) => [file, read(file)])
  return { log, manifest: rest, written, bytes: createHash('sha256').update(JSON.stringify([rest, written, lines(seen)])).digest('hex') }
}

describe('a preset of a site with unpublished content', () => {
  it('has each byte that it had before the recorder knew of reading rules, from the same requests', async () => {
    const { bytes, written, manifest } = await build(drafts)
    // Taken from the recorder as it was before it knew of the rules.
    expect(bytes).toBe('06263dba740507a6dab5304424600d00bf19a0b7db0b303441d6caeaf931ba27')
    expect(JSON.stringify(written)).not.toContain('unpublished')
    expect(manifest).not.toHaveProperty('snapshot')
  })

  it('warns with the names of the types, and finishes', async () => {
    expect((await build(drafts)).log).toContain('Unpublished content was found of these types: comment--comment, node--page. A preset has no rules for who reads it, so the mock shows it to any account that signs in.')
  })

  it('says nothing where there is none, as of an account that is blocked or of configuration that is turned off', async () => {
    expect((await build({})).log.join('\n')).not.toMatch(/unpublished/i)
  })
})
