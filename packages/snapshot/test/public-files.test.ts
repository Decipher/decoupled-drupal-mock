/** What `record` keeps of the public files, by the `files` settings of its config, against a small Drupal. */

import { afterEach, describe, expect, it } from 'vitest'
import { publicPathOf } from '../src/record/public-files'
import type { FilesList } from '../src/record/public-files'
import { closeServers } from './serve'
import type { Answer } from './serve'
import { recordSiteOf, resource, row } from './sanitize-site'
import type { Row, Site } from './sanitize-site'

afterEach(closeServers)

const PATH = '/sites/default/files/'
const none = (given: Row): Row => ({ ...given, visitor: 'none' })

/** A file entity whose bytes are at its place below a folder. */
const file = (id: string, name: string, more: Record<string, unknown> = {}, folder = PATH): Row =>
  row('file--file', id, { filename: name, uri: { value: `public://${name}`, url: `${folder}${encodeURI(name)}` }, filemime: name.endsWith('.jpg') ? 'image/jpeg' : 'application/pdf', ...more })
const image = (id: string, meta: Record<string, unknown>) => ({ data: { type: 'file--file', id, meta } })
const bytes = (count: number) => ({ headers: { 'content-type': 'image/jpeg' }, body: 'x'.repeat(count) })

const siteOf = (files: Row[], more: Site['more'] = {}): Site => ({
  types: { 'node--page': [row('node--page', 'a', { status: true }, { field_image: image('hero', { width: 1600, height: 900 }), field_icon: image('paper', { width: null, height: null }) })], 'file--file': files },
  more,
})
const some = siteOf([file('hero', '2026-10/hero one.jpg', { filesize: 30 }), file('paper', 'paper.pdf', { filesize: 10 }), file('late', 'late.jpg', { filesize: 20 })], {
  [`${PATH}2026-10/hero%20one.jpg`]: bytes(30), [`${PATH}paper.pdf`]: bytes(10), [`${PATH}late.jpg`]: bytes(20),
})
/** Records a site, and gives what the snapshot has of its files. */
const record = async (site: Site, files?: Record<string, unknown>, options: Parameters<typeof recordSiteOf>[2] = {}) => {
  const run = await recordSiteOf(site, files ? { files } : {}, options)
  expect(run.code, run.out.join('\n')).toBe(0)
  const manifest = run.manifest() as unknown as { files: Record<string, string>, snapshot: { files: string, limits: unknown } }
  return {
    ...run,
    held: Object.keys(manifest.files).filter((name) => name.startsWith('files/')).sort(),
    list: run.read<FilesList>('files.json.gz'),
    block: { files: manifest.snapshot.files, limits: manifest.snapshot.limits },
    fetched: run.seen.filter(({ url }) => /\.(jpg|pdf)/.test(url)),
  }
}

describe('the public files of a snapshot', () => {
  it('are bundled by default, and are asked for last and without credentials', async () => {
    const { held, list, block, fetched, seen, report } = await record(some, undefined, { unsanitized: true })
    expect(held).toEqual(['files/2026-10/hero one.jpg', 'files/late.jpg', 'files/paper.pdf'])
    expect(list).toBeUndefined()
    expect(block).toEqual({ files: 'bundle', limits: {} })
    expect(fetched).toHaveLength(3)
    expect(seen.slice(-3)).toEqual(fetched)
    for (const { headers } of fetched) expect(headers).not.toHaveProperty('authorization')
    expect(report()).toBeUndefined()
  })

  it('are a list of placeholders with the size of each picture, and none is asked for', async () => {
    const { held, list, block, fetched, report, out } = await record(some, { mode: 'placeholder', maxFileBytes: 5 }, { unsanitized: true })
    expect([held, fetched]).toEqual([[], []])
    expect(list).toEqual({ path: PATH, placeholders: { '2026-10/hero one.jpg': { mime: 'image/jpeg', width: 1600, height: 900 }, 'paper.pdf': { mime: 'application/pdf' }, 'late.jpg': { mime: 'image/jpeg' } } })
    expect(block).toEqual({ files: 'placeholder', limits: {} })
    expect(report()).toBeUndefined()
    expect(out).toContain('  3 with a placeholder: `files.mode` is `placeholder`')
  })

  it('are nothing but their resources where the mode is none', async () => {
    const { held, list, block, fetched, resources, report } = await record(some, { mode: 'none' })
    expect([held, fetched, list]).toEqual([[], [], undefined])
    expect(block).toEqual({ files: 'none', limits: {} })
    expect(resources('file--file')).toHaveLength(3)
    expect(report()!.json.files).toMatchObject({ mode: 'none', kept: 0, bytes: 0, placeholders: {}, left: { '`files.mode` is `none`': 3 } })
  })

  it('get a placeholder over a limit, and one that is known to be too large is not asked for', async () => {
    const each = await record(some, { maxFileBytes: 20 }, { unsanitized: true })
    expect(each.held).toEqual(['files/late.jpg', 'files/paper.pdf'])
    expect(each.list!.placeholders).toEqual({ '2026-10/hero one.jpg': { mime: 'image/jpeg', width: 1600, height: 900 } })
    expect(each.fetched).toHaveLength(2)
    expect(each.block).toEqual({ files: 'bundle', limits: { files: { maxFileBytes: 20 } } })
    // One that would pass the total is left, and a smaller one after it still fits.
    const all = await record(siteOf([...some.types['file--file']!, file('last', 'last.pdf', { filesize: 5 })], { ...some.more, [`${PATH}last.pdf`]: bytes(5) }), { mode: 'bundle', maxTotalBytes: 45 })
    const { json, markdown } = all.report()!
    expect(json.files).toMatchObject({ mode: 'bundle', kept: 3, bytes: 45, placeholders: { 'past `files.maxTotalBytes`, which is 45': { count: 1, bytes: 20 } }, left: {} })
    expect(markdown).toContain('- With a placeholder in place of its bytes: 1, 0.0 kB in all, past `files.maxTotalBytes`, which is 45')
  })

  it('go by the total with the ones that kept content uses first', async () => {
    const uuid = (at: number): string => `0000000${at}-0000-4000-8000-000000000000`
    const media = (at: number, to: string): Row => row('media--image', uuid(at), { name: 'x', status: true }, { field_file: { data: { type: 'file--file', id: to } } })
    const names = ['alone', 'unused', 'direct', 'shown', 'embedded', 'linked']
    const site: Site = {
      types: {
        'file--file': names.map((name) => file(name === 'linked' ? uuid(9) : name, `${name}.pdf`, { filesize: 10 })),
        // Nothing refers to the first one.
        'media--image': [media(1, 'unused'), media(2, 'shown'), media(3, 'embedded')],
        'node--page': [row('node--page', 'a', { status: true, body: { value: `<drupal-media data-entity-uuid="${uuid(3)}"></drupal-media><a data-entity-uuid="${uuid(9)}">` } }, { field_media: { data: [{ type: 'media--image', id: uuid(2) }] }, field_file: { data: { type: 'file--file', id: 'direct' } } })],
      },
      more: Object.fromEntries(names.map((name) => [`${PATH}${name}.pdf`, bytes(10)])),
    }
    const fetched = async (config: Record<string, unknown>) => (await record(site, config, { unsanitized: true })).fetched.map(({ url }) => url.slice(PATH.length, -4))
    expect(await fetched({ maxTotalBytes: 40 })).toEqual(['direct', 'shown', 'embedded', 'linked'])
    expect(await fetched({ maxTotalBytes: 50 })).toEqual(['direct', 'shown', 'embedded', 'linked', 'alone'])
    // The order is the list's where no file is left out for another.
    expect(await fetched({})).toEqual(names)
  })

  it('are found by the UUID that a text has of one, in capitals or not', async () => {
    const id = 'abcdef01-0000-4000-8000-000000000000'
    const site: Site = {
      types: { 'file--file': [file('alone', 'alone.pdf', { filesize: 10 }), file(id, 'embedded.pdf', { filesize: 10 })], 'node--page': [row('node--page', 'a', { status: true, body: { value: `<a data-entity-uuid="${id.toUpperCase()}">` } })] },
      more: { [`${PATH}alone.pdf`]: bytes(10), [`${PATH}embedded.pdf`]: bytes(10) },
    }
    expect((await record(site, { maxTotalBytes: 10 }, { unsanitized: true })).held).toEqual(['files/embedded.pdf'])
  })

  it('do not go first for a reference that a rule of the config takes out', async () => {
    const uuid = (at: number): string => `0000000${at}-0000-4000-8000-000000000000`
    const embed = (at: number) => ({ value: `<a data-entity-uuid="${uuid(at)}">` })
    const site: Site = {
      types: {
        'file--file': ['text', 'link', 'shown'].map((name, at) => file(uuid(at), `${name}.pdf`, { filesize: 10 })),
        'node--page': [row('node--page', 'a', { status: true, field_notes: embed(0), field_embed: embed(2) }, { field_draft: { data: { type: 'file--file', id: uuid(1) } } })],
      },
      more: Object.fromEntries(['text', 'link', 'shown'].map((name) => [`${PATH}${name}.pdf`, bytes(10)])),
    }
    const { code, seen } = await recordSiteOf(site, { files: { maxTotalBytes: 10 }, sanitize: { fields: { 'node--page.field_notes': 'null', 'node--page.field_draft': 'null' } } })
    expect(code).toBe(0)
    expect(seen.filter(({ url }) => url.endsWith('.pdf')).map(({ url }) => url)).toEqual([`${PATH}shown.pdf`])
  })

  it('are measured once they are here where the site does not say how large they are', async () => {
    const { held, list, fetched } = await record(siteOf([file('hero', 'hero.jpg'), file('paper', 'paper.pdf', { filesize: 1 })], { [`${PATH}hero.jpg`]: bytes(30), [`${PATH}paper.pdf`]: bytes(30) }), { maxFileBytes: 20 })
    expect(held).toEqual([])
    expect(Object.keys(list!.placeholders)).toHaveLength(2)
    expect(fetched).toHaveLength(2)
  })

  it('are left out with a count of each reason, and the run names none of them', async () => {
    const site = siteOf([
      file('hero', 'hero-smith.jpg'), file('gone', 'gone-smith.jpg'), row('file--file', 'private', { uri: { value: 'private://contract-smith.pdf', url: '/system/files/contract-smith.pdf' } }),
      none(row('file--file', 'hidden', { uri: { value: 'private://hidden-smith.pdf', url: '/system/files/hidden-smith.pdf' } })),
      row('file--file', 'far', { uri: { value: 'public://far-smith.jpg', url: 'https://cdn.test/far-smith.jpg' } }), row('file--file', 'temporary', { uri: { value: 'temporary://a-smith.jpg', url: '/system/temporary/a-smith.jpg' } }),
      row('file--file', 'bare'), row('file--file', 'climbs', { uri: { value: 'public://..%2Fb-smith.jpg', url: `${PATH}..%2Fb-smith.jpg` } }), row('file--file', 'odd', { uri: { value: 'public://%zz-smith.jpg', url: `${PATH}%zz-smith.jpg` } }),
    ], { [`${PATH}hero-smith.jpg`]: bytes(3), [`${PATH}gone-smith.jpg`]: { status: 403, body: {} } })
    const { report, resources, out, fetched } = await record(site)
    expect(report()!.json.files).toMatchObject({ kept: 1, bytes: 3, left: { private: 2, 'on another host': 1, 'not one of the public files': 2, 'outside the public files': 1, 403: 1, 404: 1 } })
    expect(resources('file--file')!.map(({ id }) => id)).toEqual(['hero', 'gone', 'far', 'temporary', 'bare', 'climbs', 'odd'])
    expect(report()!.json.types.find(({ type }) => type === 'file--file')!.left).toMatchObject({ 'private files': 2 })
    expect(fetched.map(({ url }) => url)).toEqual([`${PATH}hero-smith.jpg`, `${PATH}gone-smith.jpg`, `${PATH}%zz-smith.jpg`])
    expect(out).toEqual(expect.arrayContaining(['1 public files kept', '  2 left out: private', '  1 left out: 403']))
    expect(out.join('\n')).not.toContain('smith')
  })

  it('are never written outside their folder, whatever else is in the URL', async () => {
    const url = `${PATH}%2e%2e%2f%2e%2e%2fclimbed-smith.jpg?bad=%zz`
    const back = `${PATH}%2e%2e%5cclimbed-smith.jpg?bad=%zz`
    const site = siteOf([file('hero', 'hero.jpg'), row('file--file', 'climbs', { uri: { url } }), row('file--file', 'back', { uri: { url: back } })], { [`${PATH}hero.jpg`]: bytes(3), [url]: bytes(3), [back]: bytes(3) })
    const { held, fetched, beside, report } = await record(site, undefined, { unsanitized: true })
    expect(held).toEqual(['files/hero.jpg'])
    expect(fetched).toHaveLength(1)
    expect(beside().join()).not.toContain('climbed')
    expect(report()).toBeUndefined()
    expect((await record(site)).report()!.json.files.left).toMatchObject({ 'outside the public files': 2 })
  })

  it('are left out when one does not come in time', async () => {
    const { code, report } = await recordSiteOf(siteOf([file('hero', 'hero.jpg')], { [`${PATH}hero.jpg`]: { hangs: 'before' } }), { politeness: { timeoutMs: 300 } })
    expect(code).toBe(0)
    expect(report()!.json.files.left).toEqual({ 'no answer': 1 })
  })

  it('keep the resource of a private file where a rule asks for it, and never its bytes', async () => {
    const site = siteOf([row('file--file', 'private', { uri: { value: 'private://contract.pdf', url: '/system/files/contract.pdf' } })])
    const { resources, report, seen } = await recordSiteOf(site, { sanitize: { types: { 'file--file': 'keep' } } })
    expect(resources('file--file')).toHaveLength(1)
    expect(report()!.json.files.left).toEqual({ private: 1 })
    expect(seen.filter(({ url }) => url.includes('contract'))).toEqual([])
  })

  it('are kept once where two entities are of one file, with what the second knows of it', async () => {
    const url = `${PATH}hero.jpg`
    const { list, report } = await record(siteOf([row('file--file', 'first', { uri: { value: 'public://hero.jpg', url } }), file('hero', 'hero.jpg', { filesize: 7 })]), { mode: 'placeholder' }, { unsanitized: true })
    expect(list!.placeholders).toEqual({ 'hero.jpg': { mime: 'image/jpeg', width: 1600, height: 900 } })
    expect(report()).toBeUndefined()
  })
})

describe('the path of the public files', () => {
  const at = { baseUrl: 'http://site.test/drupal' }
  const entity = (value: string, url?: string) => resource('file--file', value, { uri: { value, url } })

  it('is learned from the URLs of the site, and most of them decide', () => {
    expect(publicPathOf([entity('public://a.jpg', '/sites/acme/files/a.jpg'), entity('public://2026/b%20c d.jpg', '/sites/acme/files/2026/b%2520c%20d.jpg'), entity('public://e.jpg', '/old/e.jpg')], at)).toBe('/sites/acme/files/')
    expect(publicPathOf([entity('public://a.jpg', 'http://site.test/drupal/assets/a.jpg?v=1')], at)).toBe('/drupal/assets/')
    expect(publicPathOf([entity('public://a.jpg', '/b/a.jpg'), entity('public://a.jpg', '/a/a.jpg')], at)).toBe('/a/')
  })

  it('is the usual one when no file tells', () => {
    for (const [value, url] of [['private://a.jpg', '/system/files/a.jpg'], ['public://a.jpg', 'https://cdn.test/files/a.jpg'], ['public://a.jpg', '/files/b.jpg'], ['public://a.jpg', '/a.jpg'], ['public://a.jpg', undefined], ['public://a.jpg', 'http://[']] as const) {
      expect(publicPathOf([entity(value, url)], at), url).toBe(PATH)
    }
  })

  it('is written where it is another one, and is in no line or name of the run beyond itself', async () => {
    const folder = '/assets/public/'
    const site = siteOf([file('hero', 'jane-smith/hero.jpg', {}, folder)], { [`${folder}jane-smith/hero.jpg`]: bytes(3) })
    const { held, list, out, report } = await record(site, undefined, { unsanitized: true })
    expect(held).toEqual(['files/jane-smith/hero.jpg'])
    expect(list).toEqual({ path: folder, placeholders: {} })
    expect(out.join('\n')).not.toContain('jane-smith')
    expect(report()).toBeUndefined()
    const sanitized = await record(site)
    expect(sanitized.list!.path).toBe(folder)
    expect(sanitized.report()!.json.requests).toContainEqual({ method: 'GET', family: 'files', count: 1 })
  })

  it('has the name of a folder left alone in a text', async () => {
    const folder = '/assets/public/'
    const site = siteOf([file('hero', 'jane-smith/hero.jpg', {}, folder)], { [`${folder}jane-smith/hero.jpg`]: bytes(3) })
    site.types['node--page']!.push(row('node--page', 'b', { status: true, body: `By jane-smith: ${folder}jane-smith/hero.jpg` }, { uid: { data: { type: 'user--user', id: 'jane', meta: { drupal_internal__target_id: 7 } } } }))
    site.types['user--user'] = [row('user--user', 'jane', { drupal_internal__uid: 7, name: 'jane-smith', preferred_langcode: 'en' })]
    const { resources } = await record(site)
    expect(resources('node--page')![1]!.attributes!.body).toMatch(/^By user-7: \/assets\/public\/jane-smith\//)
  })

  it('is what an error names in place of a file', async () => {
    const { code, out } = await recordSiteOf(siteOf([file('hero', 'jane-smith.jpg')], { [`${PATH}jane-smith.jpg`]: { status: 429, headers: { 'retry-after': '900' } } }))
    expect(code).toBe(2)
    expect(out.join('\n')).toContain(`GET ${PATH}{file}`)
    expect(out.join('\n')).not.toContain('jane-smith')
  })
})

describe('a public file that the site redirects', () => {
  const to = (location: string) => ({ status: 302, headers: { location }, body: '' })
  const hidden = '/people/jane-smith/jane-smith.jpg'
  const redirected = (last: Answer, politeness = {}) => recordSiteOf(siteOf([file('hero', 'hero.jpg')], { [`${PATH}hero.jpg`]: to(`${hidden}?jane-smith=1`), [`${hidden}?jane-smith=1`]: last }), { politeness })

  it('is counted and measured without the name of where it leads', async () => {
    const { code, out, report } = await redirected(bytes(5_000_000))
    expect(code, out.join('\n')).toBe(0)
    expect(report()!.json.files).toMatchObject({ kept: 1 })
    expect(out.join('\n')).toContain('largest 5.0 MB (GET /{file})')
    expect(out.join('\n')).not.toContain('jane-smith')
    expect(report()!.json.requests).toContainEqual({ method: 'GET', family: 'files', count: 2 })
  })

  it.each<[string, Answer, Record<string, unknown>]>([
    ['the site is busy', { status: 429, headers: { 'retry-after': '900' }, body: '' }, {}],
    ['half of it comes', { hangs: 'half way' }, { timeoutMs: 300 }],
  ])('is not named by the error when %s', async (_, last, politeness) => {
    const { code, out } = await redirected(last, politeness)
    expect(code).toBe(2)
    expect(out.join('\n')).toContain('GET /{file}')
    expect(out.join('\n')).not.toContain('jane-smith')
  })
})

describe('the plan of a recording', () => {
  it.each([
    [undefined, 'Files: the public files that kept content names are bundled.'], [{ mode: 'none' }, 'Files: none, as `files.mode` is `none`.'],
    [{ mode: 'placeholder' }, 'Files: a placeholder for each public file that kept content names, without its bytes.'],
    [{ maxFileBytes: 5, maxTotalBytes: 9 }, 'Files: the public files that kept content names are bundled. One over 5 bytes or past 9 bytes in all gets a placeholder.'],
  ])('says what becomes of the files with %j', async (files, line) => {
    const { out } = await recordSiteOf(some, files ? { files } : {}, { flags: ['--plan'] })
    expect(out).toContain(line)
    expect(out.includes('  The public files that the content names, without credentials')).toBe(!files || !('mode' in files))
  })
})
