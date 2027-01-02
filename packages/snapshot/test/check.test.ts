/** The `check` command, over snapshots written by `record` and over files written by hand. */

import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { main } from '../src/cli'
import { findShapes } from '../src/sanitize/shapes'
import { closeServers } from './serve'
import { recordSiteOf, resource, row } from './sanitize-site'
import type { Site } from './sanitize-site'

afterEach(() => {
  vi.restoreAllMocks()
  closeServers()
})

/** Runs `check` on a folder, where any request is a failure. */
const check = async (folder: string, ...flags: string[]) => {
  const fetched = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('sent'))
  const out: string[] = []
  const err: string[] = []
  const never = (): never => { throw new Error('called') }
  const code = await main(['check', folder, ...flags], {}, { stdout: (line) => out.push(line), stderr: (line) => err.push(line), drush: never, crawl: never })
  expect(fetched).not.toHaveBeenCalled()
  vi.restoreAllMocks()
  return { code, out, err }
}

const bytesOf = (file: string, body: unknown): Buffer => {
  const bytes = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))
  return file.endsWith('.gz') ? gzipSync(bytes) : bytes
}

/** Writes a snapshot with some files. The manifest lists them, and the recordings beside it. */
const snapshot = (files: Record<string, unknown>, recordings: Record<string, unknown> = {}, manifest: Record<string, unknown> = {}, beside = 'dump.oracle'): string => {
  const dir = mkdtempSync(join(tmpdir(), 'check-'))
  const write = (folder: string, given: Record<string, unknown>): Record<string, string> => Object.fromEntries(Object.entries(given).map(([file, body]) => {
    const path = join(dir, folder, file)
    const bytes = bytesOf(file, body)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, bytes)
    return [file, createHash('sha256').update(bytes).digest('hex')]
  }))
  const oracle = write(beside, recordings)
  write('dump', { 'manifest.json': { languages: { en: '', es: 'es' }, files: write('dump', files), oracle, ...manifest } })
  return join(dir, 'dump')
}

const NOTHING = 'Nothing was found that looks personal or secret. A check goes by the shape of a value and the name of its key, and cannot tell what a text means.'
const LOOK = expect.stringMatching(/^Look at each of these before you share the snapshot\./) as string

describe('what a value is found by', () => {
  const found = (body: unknown, file = 'other.json'): string[] => {
    const hits: string[] = []
    findShapes(file, body, ['', 'es'], (shape, place) => hits.push([shape, place].filter(Boolean).join(' ')))
    return hits
  }

  it.each([
    ['Write to sam@planted.test', 'address'], ['mailto:sam%40planted.test', 'address'], ['sam@example.com.au', 'address'], ['sam@mail.example.com', 'address'],
    ['Call +44 20 7946 0958', 'telephone'], ['+120255501001', 'telephone'],
    ['From 10.1.2.3.', 'ip'], ['http://8.8.4.4:8080/x', 'ip'], ['fe80::1', 'ip'], ['2a00:1450:4009:80b::200e', 'ip'], ['at 1:2:3:4:5:6:7:8 now', 'ip'],
    ['172.16.0.9', 'ip'], ['192.168.1.20', 'ip'], ['128.0.0.1', 'ip'], ['0.0.0.1', 'ip'], ['::2', 'ip'], ['2001:db9::1', 'ip'], ['127.0.0.1 and 10.1.2.3', 'ip'],
    // Two forms of one address, twice.
    ['::1.2.3.4', 'ip'], ['::102:304', 'ip'], ['::ffff:10.1.2.3', 'ip'], ['::ffff:a01:203', 'ip'], ['64:ff9b::8.8.4.4.', 'ip'], ['http://[::ffff:8.8.4.4]:8080/x', 'ip'],
  ])('has %s as %s', (text, shape) => { expect(found({ note: [text] })).toEqual([shape]) })

  it.each([
    'user-7@example.com', 'Ask a@example.com.', 'logo@2x.png', '555-0100', '+12025550100', '192.0.2.1', '198.51.100.7', '203.0.113.9', '2001:db8::1', '2001:0db8::1', '2001:DB8:1::7',
    '127.0.0.1', 'http://127.4.5.6:8080/x', '0.0.0.0', '::1', 'http://[::1]:8080/x', '0:0:0:0:0:0:0:1', '0:0:0:0:0:0:0:0',
    '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:192.0.2.1', '::ffff:c000:201', '::0.0.0.1', '2001:db8::192.0.2.1',
    '10.300.1.2', 'v10.1.2.3', '10.1.2.3.4', '1.2.3', '12:34:56', '2024-01-02T12:34:56+00:00', 'Foo::add', 'a::before', '::', '<path d="M1 10.1.2.3 0 1"/>', "<path d='M1 10.1.2.3 0 1'/>",
  ])('has nothing in %s', (text) => { expect(found({ note: text })).toEqual([]) })

  it('has what is at any depth under a key that names a secret', () => {
    expect(found({ api_token: 'x', settings: { password: { list: ['y', 5] } } })).toEqual(['secret', 'secret', 'secret'])
    expect(found({ api_token: '<redacted>', csrf_token: '<token>', token: 'redacted', secret: '', password: null, dsn: 0, pass: true, bypass: 'x' })).toEqual([])
  })

  it('has what is in a resource under a key that names a secret', () => {
    expect(found({ password: { type: 'credential', id: 'x', attributes: { value: 'y' }, relationships: { owner: { data: 'z' } } } })).toEqual(['secret credential.value', 'secret credential.owner', 'secret credential', 'secret credential'])
  })

  it('has a name of a field that looks personal, and does not give it', () => {
    const book = { type: 'address-book', id: 'staff', attributes: { 'sam@planted.test': 'ordinary', '+44 20 7946 0958': 'pat@planted.test' }, relationships: { 'mailto:sam%40planted.test': { data: null } } }
    expect(found({ book })).toEqual(['address address-book', 'telephone address-book', 'address address-book.*', 'address address-book'])
    expect(found({ ...book, type: 'sam@planted.test', attributes: { note: 'pat@planted.test' }, relationships: {} })).toEqual(['address *.note', 'address *'])
  })

  it('has an address that is a key', () => { expect(found({ 'sam@planted.test': 1 })).toEqual(['address']) })

  it('takes no name of a type, a field or a module for a key that names a secret', () => {
    expect(found({ links: { 'oauth2_token--oauth2_token': { href: '/x' } } })).toEqual([])
    for (const file of ['index/en.json', 'access/en.json.gz', 'accounts/1/en.json.gz', 'filters.json.gz', 'manifest.json']) expect(found({ token: 'x' }, file), file).toEqual([])
    expect(found(resource('node--page', 'a', {}, { field_token: { data: { type: 'x--y', id: 'z' } } }))).toEqual([])
  })

  it('names the type and the field of a resource, and the family of a route', () => {
    const page = resource('node--page', 'a', { field_desk: 'sam@planted.test', api_token: 'x' }, { field_image: { data: { type: 'file--file', id: 'f', meta: { alt: 'sam@planted.test' } } } })
    expect(found([page])).toEqual(['address node--page.field_desk', 'secret node--page.api_token', 'address node--page.field_image'])
    expect(found({ 'GET /es/router/translate-path?path=%2Fsam%40planted.test': { status: 200, body: { label: 'sam@planted.test', data: page } } }, 'recorded/routes.json.gz'))
      .toEqual(['address router', 'address router', 'address node--page.field_desk', 'secret node--page.api_token', 'address node--page.field_image'])
    expect(found([{ request: '/jsonapi/views/a/b?to=sam@planted.test', body: null }], 'reads.json.gz')).toEqual(['address views'])
  })

  it('is nothing in a file with nothing in it', () => {
    expect([found(null), found(null, 'recorded/routes.json.gz'), found([], 'reads.json.gz')]).toEqual([[], [], []])
  })
})

describe('the check command', () => {
  const planted = snapshot.bind(undefined, {
    'resources/en/node--page.json.gz': [resource('node--page', 'a', { body: 'sam@planted.test' }), resource('node--page', 'b', { body: 'pat@planted.test or 10.1.2.3' })],
    'files/pat@planted.test.txt': 'Ask pat@planted.test',
    'files/broken.json': '{',
    'files/a.png': Buffer.from([0x89, 0x50, 0]),
    'files/b.jpg': Buffer.from([0xff, 0xd8]),
  }, { 'reads.json.gz': [{ request: '/x', headers: {}, body: { token: 'planted' } }] })

  it('prints counts by file and field, exits 0, and prints no value', async () => {
    const { code, out, err } = await check(planted())
    expect({ code, err }).toEqual({ code: 0, err: [] })
    expect(out).toEqual([
      'Files checked: 5', 'Files with no text in them, such as pictures, which this cannot check: 2',
      'Email addresses outside example.com: 5', '  files in a name: 1', '  files: 1', '  manifest.json: 1', '  resources/en/node--page.json.gz node--page.body: 2',
      'Values under a key that names a secret: 1', '  reads.json.gz other routes: 1',
      'IP addresses, apart from loopback ones and the ranges for documentation: 1', '  resources/en/node--page.json.gz node--page.body: 1', LOOK,
    ])
    expect(out.join()).not.toMatch(/planted|10\.1/)
  })

  it('exits 3 with --strict when it finds something, and 0 when it does not', async () => {
    const { code, out, err } = await check(planted(), '--strict')
    expect(code).toBe(3)
    expect(out).toContain('  resources/en/node--page.json.gz node--page.body: 2')
    expect(err).toEqual(['7 values look personal or secret, and `--strict` was given.'])
    expect(await check(snapshot({ 'index/en.json': {} }), '--strict')).toEqual({ code: 0, out: ['Files checked: 2', NOTHING], err: [] })
  })

  it('names the hosts of links to an earlier local address, and does not fail for them with --strict', async () => {
    const link = '<a href="http://127.0.0.1:8123/planted?a=planted">planted</a> https://www.example.org/planted'
    const activity = (id: string) => resource('activity--activity', id, { field_text: { value: link, processed: link } })
    const dump = snapshot({
      'resources/en/activity--activity.json.gz': [activity('a'), activity('b')],
      'resources/en/search_server--search_server.json.gz': [resource('search_server--search_server', 's', { dependencies: {}, url: 'http://localhost:8983' })],
      'recorded/routes.json.gz': { 'GET /planted': { status: 200, body: { data: activity('a') } } },
    }, {}, { origin: 'https://drupal.invalid' })
    const { code, out, err } = await check(dump, '--strict')
    expect({ code, err }).toEqual({ code: 0, err: [] })
    expect(out).toEqual([
      'Files checked: 4', 'Links in content to a local or private address, which nobody else can open: 2', '  127.0.0.1:8123: 2',
      'Correct these links on the site and record it again. They do not count for `--strict`.', 'Links in content to other websites: 2, to 1 host', NOTHING,
    ])
    expect(out.join()).not.toMatch(/planted/)
  })

  it('checks a file that the manifest does not list, and gives no name that has an address', async () => {
    const dump = snapshot({})
    writeFileSync(join(dump, 'sam@planted.test.json'), '{"password": "planted"}')
    writeFileSync(join(dump, 'notes.txt'), 'sam@planted.test')
    const { out } = await check(dump)
    expect(out).toEqual(expect.arrayContaining(['  a file with an address in its name in a name: 1', '  a file with an address in its name: 1', '  notes.txt: 1']))
    expect(out.join()).not.toMatch(/planted/)
  })

  it('finds the recorded requests beside the snapshot by what the manifest lists, and says when they are not there', async () => {
    const requests = { 'reads.json.gz': [{ request: '/x', body: 'sam@planted.test' }] }
    for (const beside of ['dump.oracle', 'oracle']) expect((await check(snapshot({}, requests, {}, beside))).out).toContain('  reads.json.gz other routes: 1')
    const others = snapshot({}, requests)
    writeFileSync(join(`${others}.oracle`, 'reads.json.gz'), gzipSync('[]'))
    expect(await check(others)).toMatchObject({ code: 0, err: [expect.stringMatching(/^Not checked: the recorded requests\. No reads\.json\.gz /)] })
  })

  it('exits 1 for a folder that holds no whole snapshot', async () => {
    expect(await check('/nowhere/at-all')).toMatchObject({ code: 1, err: ['/nowhere/at-all has no manifest.json, so it is no finished snapshot.'] })
    const dump = snapshot({ 'index/en.json': {} })
    rmSync(join(dump, 'index/en.json'))
    expect(await check(dump)).toMatchObject({ code: 1, err: [`${dump} lacks 1 of the files its manifest lists, so it is no whole snapshot. Get another copy.`] })
  })

  it.each([['resources/en/a.json.gz', Buffer.from('plain')], ['filters.json', '{"hush": hush}'], ['manifest.json', 'hush']])('exits 1 at a damaged %s, and prints none of it', async (file, body) => {
    const dump = snapshot({ [file]: {} })
    writeFileSync(join(dump, file), body)
    const { code, err } = await check(dump)
    expect({ code, err }).toEqual({ code: 1, err: [`${file} cannot be read, so the snapshot was not checked. Record it again, or get another copy.`] })
  })

  it('exits 1 at a file it cannot read, and prints no name that has a value', async () => {
    const cases = { 'files/sam@planted.test.txt': 'files', 'sam@planted.test.json': 'a file with an address in its name', '+44 20 7946 0958.json': 'a file with a telephone number in its name' }
    for (const [name, label] of Object.entries(cases)) {
      const dump = snapshot({ 'files/a.txt': 'a' })
      symlinkSync('/nowhere/at-all', join(dump, name))
      const { code, out, err } = await check(dump)
      expect({ code, out, err }).toEqual({ code: 1, out: [], err: [`${label} cannot be read, so the snapshot was not checked. Record it again, or get another copy.`] })
    }
  })

  it('prints no name of a recording that has an address, whether it is there or not', async () => {
    const dump = snapshot({}, {}, { oracle: { 'sam@planted.test.json': 'x', 'sam%40planted.test': 'x', folder: 'x' } })
    mkdirSync(join(`${dump}.oracle`, 'folder'), { recursive: true })
    const { code, out, err } = await check(dump)
    expect(code).toBe(0)
    expect(err.map((line) => /No (.*) with the hash/.exec(line)![1])).toEqual(['a file with an address in its name', 'a file with an address in its name', 'folder'])
    expect(err.join()).not.toMatch(/planted/)
    // The manifest has the address too, and only its place is given.
    expect(out.join()).not.toMatch(/planted/)
  })

  it('takes a manifest that says nothing', async () => {
    const dump = snapshot({})
    writeFileSync(join(dump, 'manifest.json'), 'null')
    expect((await check(dump)).out).toEqual(['Files checked: 1', NOTHING])
  })
})

describe('a snapshot that `record` wrote', () => {
  const by = { uid: { data: { type: 'user--user', id: 'sam', meta: { drupal_internal__target_id: 7 } } } }
  const site: Site = {
    types: {
      'node--page': [row('node--page', 'a', { drupal_internal__nid: 1, field_desk_email: 'desk@planted.test', field_line: '020 7946 0958' }, by)],
      'user--user': [row('user--user', 'sam', { drupal_internal__uid: 7, name: 'Sam Planted', mail: 'sam@planted.test', preferred_langcode: 'en', field_ip_address: '10.1.2.3' })],
      'field_storage_config--field_storage_config': [row('field_storage_config--field_storage_config', 'line', { entity_type: 'node', field_name: 'field_line', field_storage_config_type: 'telephone' })],
      'view--view': [row('view--view', 'v', { drupal_internal__id: 'v', dependencies: {}, display: { default: { api_token: 'planted' } } })],
    },
    config: ['view--view'],
  }
  const requests = ['/jsonapi/node/page/a']

  it('has nothing left with the defaults, wherever the snapshot was moved to', async () => {
    const { code, folder } = await recordSiteOf(site, {}, { requests })
    expect(code).toBe(0)
    const dir = mkdtempSync(join(tmpdir(), 'moved-'))
    for (const name of ['dump', 'oracle']) renameSync(join(folder, name), join(dir, name))
    expect(readFileSync(join(dir, 'dump/manifest.json'), 'utf8')).toContain('reads.json.gz')
    expect(await check(join(dir, 'dump'), '--strict')).toMatchObject({ code: 0, err: [], out: expect.arrayContaining([NOTHING]) as string[] })
  })

  it.each([[0, 'gets a hash for its name', {}], [3, 'keeps its name', { sanitize: { files: { hashNames: false } } }]])('exits %i with --strict when a file with an address in its name %s', async (exit, _, config) => {
    const path = '2026-10/cv sam@planted.test.txt'
    const url = `/sites/default/files/${path.replaceAll(' ', '%20')}`
    const { code, folder } = await recordSiteOf({ types: { 'file--file': [row('file--file', 'f', { drupal_internal__fid: 1, filename: 'cv sam@planted.test.txt', uri: { value: `public://${path}`, url } })] }, more: { [url]: { body: 'plain' } } }, config)
    expect(code).toBe(0)
    expect((await check(join(folder, 'dump'), '--strict')).code).toBe(exit)
  })

  it('fails the gate with an address in a field that a rule keeps, and names the type and the field', async () => {
    const { folder } = await recordSiteOf(site, { sanitize: { fields: { 'node--page.field_desk_email': 'keep' } } }, { requests })
    const { code, out } = await check(join(folder, 'dump'), '--strict')
    expect(code).toBe(3)
    expect(out).toContain('  resources/en/node--page.json.gz node--page.field_desk_email: 1')
    expect(out).toContain('  reads.json.gz node--page.field_desk_email: 1')
    expect(out.join()).not.toMatch(/planted/)
  })
})
