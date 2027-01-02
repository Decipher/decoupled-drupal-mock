/** The names that public files have in a sanitized snapshot, and every place where one is written. */

import type { Resource } from 'decoupled-drupal-mock'
import { afterEach, describe, expect, it } from 'vitest'
import { createFileNames, renameFiles } from '../src/sanitize/file-names'
import { closeServers } from './serve'
import { recordSiteOf, resource, row } from './sanitize-site'
import type { Row, Site } from './sanitize-site'

afterEach(closeServers)

const PATH = '/sites/default/files/'
const NAME = /^[0-9a-f]{16}\.[a-z0-9]+$/

describe('the name of a public file', () => {
  const names = createFileNames([
    { id: 'a', key: '9', paths: ['2026-10/jane smith (1).JPG'], filename: 'Jane Smith.JPG' }, { id: 'b', key: '10', paths: ['2026-10/jane smith (1).JPG'] },
    { id: 'c', key: '11', paths: ['cv.pdf'] }, { id: 'd', key: '12', paths: ['old/cv.pdf'] }, { id: 'e', key: '13', paths: ['people/README'] }, { id: 'f', key: 'uuid', paths: ["o'neil & co.png"] },
  ], PATH)
  const [jane, cv, old, readme, co] = ['2026-10/jane smith (1).JPG', 'cv.pdf', 'old/cv.pdf', 'people/README', "o'neil & co.png"].map((path) => names.pathOf(path).split('/').at(-1)!) as [string, string, string, string, string]

  it('is a short hash with the extension in lower case, in the folder it was in', () => {
    expect(jane).toMatch(/^[0-9a-f]{16}\.jpg$/)
    expect(names.pathOf('2026-10/jane smith (1).JPG')).toBe(`2026-10/${jane}`)
    expect(cv).toMatch(NAME)
    expect(readme).toMatch(/^[0-9a-f]{16}$/)
    expect(new Set([jane, cv, old, readme, co]).size).toBe(5)
  })

  it('is made from the key and not from the path, and is that of the first key where two are of one file', () => {
    const again = createFileNames([{ id: 'x', key: '10', paths: ['z.jpg'] }, { id: 'y', key: '9', paths: ['z.jpg'] }], PATH)
    expect(again.pathOf('z.jpg')).toBe(jane)
    expect(createFileNames([{ id: 'x', key: 'b', paths: ['z.jpg'] }, { id: 'y', key: 'a', paths: ['z.jpg'] }], PATH).pathOf('z.jpg')).toBe(createFileNames([{ id: 'y', key: 'a', paths: ['z.jpg'] }], PATH).pathOf('z.jpg'))
  })

  it.each<[string, string]>([
    ['public://2026-10/jane smith (1).JPG', `public://2026-10/${jane}`],
    [`${PATH}2026-10/jane%20smith%20%281%29.JPG?h=1`, `${PATH}2026-10/${jane}?h=1`],
    [`${PATH}2026-10/jane%20smith%20(1).JPG`, `${PATH}2026-10/${jane}`],
    [`<img src="${PATH}styles/large/public/2026-10/jane%20smith%20%281%29.JPG?itok=x_1" alt="Jane">`, `<img src="${PATH}styles/large/public/2026-10/${jane}?itok=x_1" alt="Jane">`],
    [`${PATH}styles/large/public/2026-10/jane%20smith%20%281%29.JPG.webp?itok=x`, `${PATH}styles/large/public/2026-10/${jane}.webp?itok=x`],
    [`/_next/image?url=${encodeURIComponent(`${PATH}2026-10/jane%20smith%20%281%29.JPG?itok=x`)}&w=64`, `/_next/image?url=${encodeURIComponent(`${PATH}2026-10/${jane}?itok=x`)}&w=64`],
    ['{"src":"\\/sites\\/default\\/files\\/old\\/cv.pdf"}', `{"src":"\\/sites\\/default\\/files\\/old\\/${old}"}`],
    ['/router?path=%2fsites%2fdefault%2ffiles%2fold%2fcv.pdf', `/router?path=%2fsites%2fdefault%2ffiles%2fold%2f${old}`],
    [`https://cdn.test${PATH}cv.pdf.`, `https://cdn.test${PATH}${cv}.`],
    [`${PATH}cv.pdf and ${PATH}old/cv.pdf`, `${PATH}${cv} and ${PATH}old/${old}`],
    ['See Jane Smith.JPG, cv.pdf', `See ${jane}, ${cv}`],
    [`${PATH}o%27neil%20%26%20co.png or o&#039;neil &amp; co.png`, `${PATH}${co} or ${co}`],
    [`${PATH}people/README`, `${PATH}people/${readme}`],
  ])('takes the place of the one in %s', (text, expected) => { expect(names.text(text)).toBe(expected) })

  it.each<[string, string]>([
    [`${PATH}2025-01/sam-planted.PDF?x=1`, `${PATH}2025-01/not-recorded.pdf?x=1`], ['public://sam-planted.jpg', 'public://not-recorded.jpg'],
    [`(${PATH}styles/large/public/sam-planted.jpg.webp).`, `(${PATH}styles/large/public/not-recorded.webp).`], [`x=${encodeURIComponent(`${PATH}a/sam.jpg?itok=1`)}`, `x=${encodeURIComponent(`${PATH}a/not-recorded.jpg?itok=1`)}`],
    ['public://2026-10/sam planted.jpg', 'public://2026-10/not-recorded.jpg'],
  ])('is a fixed one for a file that nothing describes, in %s', (text, expected) => { expect(names.text(text)).toBe(expected) })

  it.each(['old-cv.pdf', 'cv.pdfs', 'my_cv.pdf', 'CV.pdf', 'README', `${PATH}people`, `${PATH}`, 'public://2026-10/generic', '/system/files/sam.pdf', '1.5 and v2.0'])('leaves %s', (text) => { expect(names.text(text)).toBe(text) })

  it('is the same when a text is looked through again', () => {
    const once = names.text(`${PATH}cv.pdf ${PATH}styles/a/public/cv.pdf.webp ${PATH}people/README ${PATH}gone.pdf`)
    expect(names.text(once)).toBe(once)
  })

  it('is looked for below the path the site has its files at', () => {
    const elsewhere = createFileNames([{ id: 'c', key: '11', paths: ['cv.pdf'] }], '/assets/public/')
    expect(elsewhere.text('/assets/public/cv.pdf /assets/public/sam.pdf')).toBe(`/assets/public/${cv} /assets/public/not-recorded.pdf`)
  })
})

describe('the entity of a public file', () => {
  it('has the new name in its other fields and in the query of its URL too', () => {
    const names = createFileNames([{ id: 'one', key: '1', paths: ['2026-10/jane-smith.jpg'], filename: 'jane-smith.jpg' }], PATH)
    const made = names.nameOf('one')!
    const attributes = (name: string) => ({
      filename: name, uri: { value: `public://2026-10/${name}`, url: `${PATH}2026-10/${name}?download=${name}` }, filemime: 'image/jpeg',
      image_style_uri: [{ large: `${PATH}styles/large/public/2026-10/${name}?itok=x` }], note: `From ${name}`,
    })
    const given = resource('file--file', 'one', attributes('jane-smith.jpg'))
    expect((renameFiles(given, names) as Resource).attributes).toEqual(attributes(made))
    expect(given.attributes).toEqual(attributes('jane-smith.jpg'))
  })
})

describe('a recording of public files', () => {
  const file = (id: string, fid: number, path: string, more: Record<string, unknown> = {}): Row =>
    row('file--file', id, { drupal_internal__fid: fid, filename: path.split('/').at(-1), uri: { value: `public://${path}`, url: `${PATH}${path}` }, filemime: 'image/jpeg', ...more })
  const link = `<a href="${PATH}2026-10/pat-smith.jpg">Read</a>`
  const same = { headers: { 'content-type': 'image/jpeg' }, body: 'same' }
  const site: Site = {
    types: {
      'node--page': [row('node--page', 'a', { status: true, body: link, style: { url: `${PATH}styles/large/public/2026-10/pat-smith.jpg?itok=abc` } })],
      'media--document': [row('media--document', 'm', { status: true, name: 'pat-smith.jpg' })],
      'file--file': [
        file('one', 1, '2026-10/pat-smith.jpg'), file('two', 2, '2026-11/other.jpg', { filename: 'pat-smith.jpg' }), row('file--file', 'far', { filename: 'far.jpg', uri: { value: 'public://far.jpg', url: 'https://cdn.test/far.jpg' } }),
        row('file--file', 'bare', { filemime: 'image/jpeg' }), row('file--file', 'plain', { filename: 'plain.jpg', uri: { url: `${PATH}plain.jpg` } }),
        { ...file('hidden', 3, 'hidden.jpg'), visitor: 'none' },
      ],
    },
    more: {
      [`${PATH}2026-10/pat-smith.jpg`]: same, [`${PATH}2026-11/other.jpg`]: same, [`${PATH}plain.jpg`]: same,
      [`/find?path=${encodeURIComponent(`${PATH}2026-10/pat-smith.jpg`)}`]: { body: { found: `${PATH}2026-10/pat-smith.jpg`, 'x.pat-smith.jpg': 1, by: { [`${PATH}a.jpg`]: 1, [`${PATH}b.jpg`]: 2 }, hidden: `${PATH}hidden.jpg` } },
      [`/jsonapi/node/page?x=pat-smith.jpg`]: { body: { data: [] } },
    },
  }
  const asked = [`/find?path=${encodeURIComponent(`${PATH}2026-10/pat-smith.jpg`)}`]
  const record = async (config: Record<string, unknown> = {}, options: Parameters<typeof recordSiteOf>[2] = {}) => {
    const run = await recordSiteOf(site, { routes: asked, ...config }, { requests: asked, ...options })
    expect(run.code, run.out.join('\n')).toBe(0)
    const held = Object.keys(run.manifest().files).filter((name) => name.startsWith('files/')).sort()
    const { sanitize } = (run.manifest() as unknown as { snapshot: { sanitize: { hashNames?: false, policy: string } } }).snapshot
    return { ...run, held, sanitize, entities: run.resources('file--file')!.map(({ attributes }) => attributes as { filename: string, uri: { value: string, url: string } }) }
  }

  it('has one name for each file, wherever it is written, and a name of its own for one with the same bytes', async () => {
    const { entities: [one, two, far, bare, plain], held, resources, recorded, reads, everything, report, sanitize, out } = await record()
    expect(one!.filename).toMatch(NAME)
    expect(one).toMatchObject({ uri: { value: `public://2026-10/${one!.filename}`, url: `${PATH}2026-10/${one!.filename}` } })
    expect(two).toMatchObject({ uri: { value: `public://2026-11/${two!.filename}`, url: `${PATH}2026-11/${two!.filename}` } })
    expect(two!.filename).not.toBe(one!.filename)
    // The file is on another host, and its name is a public file's all the same.
    expect(far!.uri.url).toBe(`https://cdn.test/${far!.filename}`)
    expect(bare).toEqual({ filemime: 'image/jpeg' })
    expect(plain!.uri).toEqual({ url: `${PATH}${plain!.filename}` })
    expect(held).toEqual([`files/2026-10/${one!.filename}`, `files/${plain!.filename}`, `files/2026-11/${two!.filename}`].sort())
    expect(resources('node--page')![0]!.attributes).toMatchObject({ body: `<a href="${PATH}2026-10/${one!.filename}">Read</a>`, style: { url: `${PATH}styles/large/public/2026-10/${one!.filename}?itok=abc` } })
    expect(resources('media--document')![0]!.attributes!.name).toBe(one!.filename)
    const request = `/find?path=${encodeURIComponent(`${PATH}2026-10/${one!.filename}`)}`
    expect(recorded()[`GET ${request}`]!.body).toMatchObject({ found: `${PATH}2026-10/${one!.filename}`, by: { [`${PATH}not-recorded.jpg`]: 1, [`${PATH}not-recorded.jpg.2`]: 2 } })
    expect(reads()[0]!.request).toBe(request)
    expect(everything()).not.toMatch(/pat-smith|far\.jpg|plain\.jpg|hidden\.jpg|other\.jpg/)
    expect(report()!.json.files.renamed).toMatchObject({ files: 5 })
    expect(report()!.markdown).toMatch(/Names of public files replaced by a hash: 5\./)
    expect(out.some((line) => line.startsWith('Names of public files replaced by a hash: 5'))).toBe(true)
    expect(sanitize).not.toHaveProperty('hashNames')
  })

  it('counts the links to a file that nothing describes which are in the snapshot, and not those of a page that is left out', async () => {
    const page = { headers: { 'content-type': 'text/html' }, body: `<!DOCTYPE html><link href="${PATH}css/a.css"><img src="${PATH}gone.jpg">` }
    const { code, report } = await recordSiteOf({ types: { 'node--page': [row('node--page', 'a', { body: `<img src="${PATH}gone.jpg">` })] }, more: { '/themed': page } }, { routes: ['/themed'] })
    expect(code).toBe(0)
    // One for each language.
    expect(report()!.json.files.renamed).toEqual({ files: 0, unknown: 2 })
  })

  it('gives the same names in every run, in each mode, to whoever reads', async () => {
    const [first, second, visitor, placeholder, none] = [await record(), await record(), await record({}, { visitor: true }), await record({ files: { mode: 'placeholder' } }), await record({ files: { mode: 'none' } })]
    for (const { entities } of [second!, visitor!, placeholder!, none!]) expect(entities).toEqual(first!.entities)
    expect(Object.keys(placeholder!.read<{ placeholders: object }>('files.json.gz')!.placeholders).map((path) => `files/${path}`).sort()).toEqual(first!.held)
  })

  it('leaves the names where nothing is sanitized, and where the config says so', async () => {
    const off = await record({}, { unsanitized: true })
    expect(off.held).toEqual(['files/2026-10/pat-smith.jpg', 'files/2026-11/other.jpg', 'files/plain.jpg'])
    const kept = await record({ sanitize: { files: { hashNames: false } } })
    expect(kept.held).toEqual(off.held)
    expect(kept.sanitize.hashNames).toBe(false)
    expect(kept.report()!.json.files).not.toHaveProperty('renamed')
    expect(kept.sanitize.policy).not.toBe((await record()).sanitize.policy)
  })

  it('leaves out a request that goes by the name of a file', async () => {
    const { reads, report } = await record({}, { requests: ['/jsonapi/file/file?sort=filename', '/jsonapi/file/file?filter[uri.value]=x', '/jsonapi/file/file?sort=filesize'] })
    expect(reads().map(({ request }) => request)).toEqual(['/jsonapi/file/file?sort=filesize'])
    expect(report()!.json.recordings.requestsLeft.replaced).toBe(2)
  })

  it('is said in the plan', async () => {
    const planned = async (config: Record<string, unknown>, unsanitized = false) => (await recordSiteOf(site, config, { flags: ['--plan'], unsanitized })).out.join('\n')
    expect(await planned({})).toContain('File names: a hash takes the place of each.')
    expect(await planned({ sanitize: { files: { hashNames: false } } })).toContain('File names: kept.')
    expect(await planned({}, true)).not.toContain('File names')
  })
})

describe('the --strict option', () => {
  const by = { uid: { data: { type: 'user--user', id: 'u7', meta: { drupal_internal__target_id: 7 } } } }
  const siteAt = (path: string, url = `${PATH}${path}`): Site => ({
    types: {
      'node--page': [row('node--page', 'a', { status: true }, by)],
      'user--user': [row('user--user', 'u7', { drupal_internal__uid: 7, name: 'Jane Smith', preferred_langcode: 'en' })],
      'file--file': [row('file--file', 'f', { filename: path.split('/').at(-1), uri: { value: `public://${path}`, url } })],
    },
    more: { [url]: { body: 'bytes' } },
  })
  const strict = (site: Site, config: Record<string, unknown> = {}) => recordSiteOf(site, config, { flags: ['--strict'] })

  it('takes a file that is named for a person, as its name is not kept', async () => {
    const { code, out } = await strict(siteAt('jane-smith-cv.pdf'))
    expect(code, out.join('\n')).toBe(0)
  })

  it('stops at one whose name is kept, and at a folder that is named for a person', async () => {
    for (const run of [await strict(siteAt('jane-smith-cv.pdf'), { sanitize: { files: { hashNames: false } } }), await strict(siteAt('jane-smith/cv.pdf'))]) {
      expect(run.code).toBe(3)
      expect(run.out.join('\n')).toMatch(/\d replaced values are left in the folder or the name of a file\./)
      expect(run.out.join('\n')).not.toMatch(/jane/i)
    }
  })

  it('has a folder counted in the report, which does not print it', async () => {
    const { report } = await recordSiteOf(siteAt('jane-smith/cv.pdf'))
    expect(report()!.json.sweep.hits.file).toEqual({ 'file--file.uri': 4 })
    expect(report()!.markdown).toContain('Left in the folder or the name of a file')
    expect(report()!.markdown).not.toMatch(/jane/i)
  })
})
