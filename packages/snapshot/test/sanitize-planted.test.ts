/**
 * The proof that a snapshot holds nothing the defaults should have taken out. It records a site with planted values and
 * reads every byte that was written. The same site recorded as it is shows that each value would be there.
 */

import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { afterEach, describe, expect, it } from 'vitest'
import { BY_RULE, KEPT, LEFT_OUT, mention, PARTS, planted, PLACES, REPLACED, replaced, requests, routes, WITHOUT_PARTS } from './planted-site'
import { recordSiteOf, withDrafts } from './sanitize-site'
import { closeServers } from './serve'

afterEach(closeServers)

const GIVEN = ['config.json', 'requests.txt']

/** Every file below a folder with its path and what it holds, unpacked where it is packed. What the test wrote is left out. */
const written = (folder: string): Array<[string, string]> => readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile() && !GIVEN.includes(entry.name)).map((entry) => {
  const path = join(entry.parentPath, entry.name)
  const bytes = readFileSync(path)
  return [relative(folder, path), (entry.name.endsWith('.gz') ? gunzipSync(bytes) : bytes).toString('utf8')]
})

/** Records the site, and gives what was written and printed. */
const record = async (options: { visitor?: boolean, unsanitized?: boolean }, config: Record<string, unknown> = {}) => {
  const { code, out, folder, report } = await recordSiteOf(planted, withDrafts({ routes, hiddenFields: true, ...config }), { requests, ...options })
  expect(code, out.join('\n')).toBe(0)
  const files = written(folder)
  const everything = [...files.flat(), ...out].join('\n')
  /** The values that none of it has, in any of the ways a file writes them. */
  const lacks = (values: Iterable<string>): string[] => [...values].filter((value) => ![value, encodeURIComponent(value), value.replaceAll('/', '\\/')].some((form) => everything.includes(form)))
  return { files, out, everything, lacks, report }
}

const taken = [...Object.values(REPLACED), ...Object.values(LEFT_OUT)]
const mentions = PLACES.map(mention)

describe('a site with planted values', () => {
  it('has every one of them in a recording that is left as it was read', async () => {
    const { lacks, files } = await record({ unsanitized: true })
    expect(lacks([...taken, ...mentions, ...Object.values(KEPT), BY_RULE.value])).toEqual([])
    expect(files.map(([file]) => file)).toEqual(expect.arrayContaining(['dump/access/en.json.gz', 'dump/recorded/routes.json.gz', 'dump/resources/es/node--page.json.gz', 'oracle/reads.json.gz']))
  })

  it('has a file named for a person under one other name in each place, and in the path of its bytes', async () => {
    const own = await record({ unsanitized: true })
    expect(own.files.map(([file]) => file)).toContain('dump/files/2026-10/planted-author.jpg')
    for (const visitor of [false, true]) {
      const { files, everything } = await record({ visitor })
      const [path] = files.find(([file]) => file.startsWith('dump/files/2026-10/'))!
      const name = path.split('/').at(-1)!
      expect(name).toMatch(/^[0-9a-f]{16}\.jpg$/)
      const page = files.find(([file]) => file === 'dump/resources/en/node--page.json.gz')![1]
      for (const link of [`/sites/default/files/2026-10/${name}`, `/sites/default/files/styles/large/public/2026-10/${name}?itok=a1B2c3D4`, '/sites/default/files/not-recorded.pdf']) expect(page).toContain(link)
      expect(files.find(([file]) => file === 'dump/resources/en/file--file.json.gz')![1]).toContain(`public://2026-10/${name}`)
      expect(everything).not.toMatch(/planted-(author|stranger)\.(jpg|pdf)/)
    }
  })

  it.each([['an administrator', false], ['a visitor', true]])('has the draft that Drupal only names in each place that names it, when it is left as %s read it', async (_, visitor) => {
    const { files } = await record({ unsanitized: true, visitor })
    const id = LEFT_OUT['the id of a draft that Drupal only names']
    expect(files.filter(([, text]) => text.includes(id)).map(([file]) => file)).toEqual(expect.arrayContaining(['dump/access/en.json.gz', 'dump/resources/en/node--page.json.gz', 'dump/recorded/routes.json.gz', 'oracle/reads.json.gz']))
  })

  it('has none of them in any byte that is written with the default rules and the drafts, or on the terminal', async () => {
    const { files, out, everything, lacks } = await record({})
    expect(files.map(([file]) => file)).toEqual(expect.arrayContaining(['dump.report/report.md', 'dump.report/report.json', 'dump/manifest.json', 'dump/recorded/routes.json.gz', 'oracle/reads.json.gz']))
    expect(files.filter((file) => file.some((text) => /planted/i.test(text))).map(([file]) => file)).toEqual([])
    expect(out.filter((line) => /planted/i.test(line))).toEqual([])
    // A hash of a value could be looked up, so none is made of one.
    const hashes = [...taken, ...mentions].flatMap((value) => ['sha256', 'sha1', 'md5'].map((name) => createHash(name).update(value).digest('hex')))
    expect(hashes.filter((hash) => everything.includes(hash))).toEqual([])
    // Each place is still there, and names the made-up account.
    expect(lacks(PLACES.map(replaced))).toEqual([])
  })

  it('has a valid value in each field of an account that lost its own', async () => {
    const { files } = await record({})
    const accounts = JSON.parse(files.find(([file]) => file === 'dump/resources/en/user--user.json.gz')![1]) as Array<{ id: string, attributes: Record<string, unknown> }>
    expect(accounts.find(({ id }) => id === 'author')!.attributes).toMatchObject({
      field_site: { uri: 'https://example.com/user-7', title: 'redacted' }, field_settings: '{"note":"redacted"}', field_diet: KEPT['a choice from a list, of an account'],
      metatag: [{ tag: 'meta', attributes: { name: 'title', content: 'redacted' } }, { tag: 'link', attributes: { rel: 'canonical', href: 'https://example.com/user-7' } }],
    })
  })

  it('has none but the addresses in its texts when a visitor reads it, who is not told whose they are', async () => {
    const { everything, lacks } = await record({ visitor: true })
    expect(everything.match(/planted(?!\.[a-z]+(@|%40)site\.test)/gi)).toBeNull()
    expect(lacks(taken)).toEqual(taken)
    expect(lacks(PLACES.filter((place) => place !== 'refusal').map((place) => replaced(place).split(',')[0]!))).toEqual([])
  })

  it.each([['an administrator', false], ['a visitor', true]])('keeps the texts that no page shows and counts them, or has them in no byte, as %s reads it', async (_, visitor) => {
    const texts = Object.values(PARTS)
    const { lacks, report } = await record({ visitor })
    expect(lacks(texts)).toEqual([])
    expect(report()!.json.unreferenced).toEqual([{ type: 'paragraph--remark', unreferenced: 2, revisions: 1 }])
    for (const text of texts) expect(report()!.markdown).not.toContain(text)
    const without = await record({ visitor }, { sanitize: WITHOUT_PARTS })
    expect(without.lacks(texts)).toEqual(texts)
    expect(without.lacks(['A remark'])).toEqual([])
  })

  it('is reported with the values that were kept, in counts and without one of them', async () => {
    const { report, lacks } = await record({}, { languages: { en: '' }, sanitize: { fields: { [BY_RULE.field]: 'keep' } } })
    expect(lacks([...Object.values(KEPT), BY_RULE.value])).toEqual([])
    const { json, markdown } = report()!
    expect(json.keptByRule).toEqual([{ field: BY_RULE.field, count: 1 }])
    expect(json.choices).toEqual([{ field: 'user--user.field_diet', rule: 'user.*', count: 1 }])
    expect(json.invalid).toEqual([])
    expect(json.personal).toEqual(expect.arrayContaining([
      { field: 'node--page.field_notes', look: 'address', count: 1 }, { field: 'node--page.field_notes', look: 'telephone', count: 1 },
      { field: 'node--page.field_first_name', look: 'name', count: 1 }, { field: BY_RULE.field, look: 'address', count: 1 },
    ]))
    // The page is in its type, in the view and in a request.
    expect(json.sweep.hits).toMatchObject({ configuration: { 'user_role--user_role.label': 1 }, joined: { 'node--page.field_joined': 3 } })
    expect(json.sweep.hits.file['file--file.uri']).toBeGreaterThan(0)
    expect(json.sweep.hits.common['node--page.field_notes']).toBeGreaterThan(0)
    for (const value of [...Object.values(KEPT), BY_RULE.value]) for (const written of [markdown, JSON.stringify(json)]) expect(written).not.toContain(value)
  })
})
