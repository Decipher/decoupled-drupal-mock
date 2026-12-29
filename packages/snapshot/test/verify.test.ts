/** The `verify` command, over snapshots that `record` wrote and over ones written by hand. */

import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { replay } from '../src/compare/replay'
import type { RecordedRead } from '../src/compare/answers'
import { finished, MANIFEST, runOn } from './finished'
import type { Files } from './finished'
import { omitted, recordSiteOf, resource, row } from './sanitize-site'
import type { Site } from './sanitize-site'
import { closeServers } from './serve'

afterEach(closeServers)

const umami = fileURLToPath(new URL('../../../presets/umami/dump', import.meta.url))
const JSONAPI = { 'content-type': 'application/vnd.api+json' }
const read = (request: string, status: number, body: unknown, more: Partial<RecordedRead> = {}): RecordedRead => ({ request, status, headers: JSONAPI, body, ...more })
const HELLO = { hello: { name: 'planted', list: [1, 2] } }
/** A snapshot that answers `/hello`, with some requests recorded. */
const withReads = (reads: unknown, manifest: Files = {}, beside?: string) => finished({ 'recorded/routes.json.gz': { 'GET /hello': { status: 200, headers: JSONAPI, body: HELLO }, 'GET /page': { status: 404, headers: { 'content-type': 'text/html' }, body: '<html>one</html>' } } }, manifest, { 'reads.json.gz': reads }, beside)

describe('the verify command', () => {
  it('exits 0 when every request of a preset is answered as the site did', async () => {
    const { code, out, err } = await runOn('verify', umami)
    expect({ code, err }).toEqual({ code: 0, err: [] })
    expect(out[0]).toMatch(/^Recorded requests: \d{3}$/)
    expect(out[1]).toBe(out[0]!.replace('Recorded requests', 'Answered as the site did'))
    expect(out).toContain('Not replayed: writes.json.gz. `verify` sends no request that writes.')
  })

  it('says how many are held to the status and headers alone, as their answer is a page or a text', async () => {
    const { code, out } = await runOn('verify', withReads([read('/hello', 200, HELLO), read('/page', 404, '<html>two</html>')]))
    expect({ code, out }).toEqual({ code: 0, out: ['Recorded requests: 2', 'Answered as the site did: 2', '  1 of them by the status and headers alone, as the answer is a page or a text'] })
  })

  it('says how many answers named what the site omits where the mock does not, and compares the rest of them', async () => {
    const meta = omitted('/jsonapi/node/page/a')
    const { code, out } = await runOn('verify', withReads([read('/hello', 200, HELLO), read('/hello', 200, { ...HELLO, meta }), read('/hello', 200, { hello: {}, meta })]))
    expect({ code, out: out.slice(0, 5) }).toEqual({ code: 3, out: [
      'Recorded requests: 3', 'Answered as the site did: 2', 'Compared without the list of what the site omits, as the mock does not give one: 2',
      'Not answered as the site did: 1', '  hello.name, not in the site: 1',
    ] })
  })

  it('exits 3 at a mismatch, and prints the request and where the answers differ, without a value', async () => {
    const body = { hello: { name: 'secret', list: [1, 2] } }
    const { code, out, err } = await runOn('verify', withReads([read('/hello', 200, HELLO), read('/hello?a=1', 200, HELLO), read('/hello', 200, body), read('/hello', 200, body), read('/hello', 200, { hello: { ...HELLO.hello, list: [1] } })]))
    expect(code).toBe(3)
    expect(err).toEqual(['4 of 5 recorded requests are not answered as the site did.'])
    expect(out).toEqual([
      'Recorded requests: 5', 'Answered as the site did: 1', 'Not answered as the site did: 4',
      '  hello.name, another string: 2', '  status, 200 to 404: 1', '  hello.list, another length: 1',
      'GET /hello?a=1', '  status: the site answered 200 and the mock 404',
      'GET /hello', '  hello.name: the mock has another string',
      'GET /hello', '  hello.name: the mock has another string',
      'GET /hello', '  hello.list: the site has 1 and the mock 2',
    ])
    expect(out.join()).not.toMatch(/planted|secret/)
  })

  it.each([
    ['no request', () => finished(), 'has no recorded requests, so there is nothing to replay. Name a file of requests in `requests` of the config, and record the site again.'],
    ['requests that were all left out', () => withReads([]), 'has no recorded requests left. Sanitizing leaves out a request whose answer it takes something from.'],
  ])('exits 1 for a snapshot with %s', async (_, make, message) => {
    const dump = make()
    expect(await runOn('verify', dump)).toEqual({ code: 1, out: [], err: [`${dump} ${message}`], text: '' })
  })

  it('says that a sanitized snapshot has the requests that remain', async () => {
    const { out } = await runOn('verify', withReads([read('/hello', 200, HELLO)], { snapshot: { access: 'visitor', sanitize: { sanitized: true } } }))
    expect(out.at(-1)).toBe('Sanitizing leaves out a request whose answer it takes something from, so these are the ones that remain.')
  })

  it.each([
    [['verify'], '`verify` needs a snapshot.'],
    [['verify', 'a', 'b'], '`verify` takes one snapshot, and 2 were given.'],
    [['verify', 'a', '--strict'], '`verify` does not take the option --strict.'],
  ])('exits 1 for %j', async (argv, message) => {
    expect(await runOn(...argv)).toMatchObject({ code: 1, out: [], err: [message, expect.stringContaining('Usage:')] })
  })

  it('exits 1 for a folder that is no whole snapshot, or one the mock cannot load, and quotes nothing of it', async () => {
    expect(await runOn('verify', '/nowhere/at-all')).toMatchObject({ code: 1, err: ['/nowhere/at-all has no manifest.json, so it is no finished snapshot.'] })
    const lacking = withReads([])
    rmSync(join(lacking, 'recorded/routes.json.gz'))
    expect(await runOn('verify', lacking)).toMatchObject({ code: 1, err: [expect.stringContaining('lacks 1 of the files its manifest lists')] })
    const changed = withReads([read('/hello', 200, HELLO)])
    writeFileSync(join(changed, 'recorded/routes.json.gz'), 'hush')
    expect(await runOn('verify', changed)).toMatchObject({ code: 1, out: [], err: [`The mock cannot load ${changed}: recorded/routes.json.gz does not match the manifest of s: it has changed since the build.`] })
    const named = withReads([read('/hello', 200, HELLO)])
    writeFileSync(join(named, 'sam@planted.test.json'), '{}')
    expect((await runOn('verify', named)).err).toEqual([`The mock cannot load ${named}: a file in it is not the one its manifest lists.`])
    expect(await runOn('verify', withReads([read('/hello', 200, HELLO)], { format: 2 }))).toMatchObject({ code: 1, err: [expect.stringContaining('is a dump of format 2, and this engine reads format 1')] })
  })
})

describe('where two answers first differ', () => {
  const HTTP = { 'cache-control': 'max-age=60, public', vary: 'Cookie, X-Consumer-ID', expires: 'never', 'content-language': 'en' }
  /** Replays one request against a mock that answers as told. */
  const first = (site: Partial<RecordedRead>, mock: { status?: number, headers?: Record<string, string>, body?: unknown } | Error) => {
    const { matched, mismatches } = replay({
      handle: () => { if (mock instanceof Error) throw mock; return { status: 200, headers: {}, body: undefined, ...mock } },
      tokenFor: (name) => { if (name !== 'ann') throw new Error('hush'); return { access: 'given' } },
    }, [{ request: '/x', status: 200, headers: {}, body: undefined, ...site }], MANIFEST)
    return matched ? 'match' : `${mismatches[0]!.kind} | ${mismatches[0]!.detail}`
  }
  const page = (title: unknown) => ({ data: [{ type: 'node--page', id: 'a', attributes: { title } }] })

  it.each<[string, Partial<RecordedRead>, Parameters<typeof first>[1], string]>([
    ['the same body, with its keys in another order', { body: { a: 1, b: [null] } }, { body: { b: [null], a: 1 } }, 'match'],
    ['a key the mock gives no value, which JSON leaves out', { body: { a: 1 } }, { body: { a: 1, b: undefined } }, 'match'],
    ['a key the mock lacks', { body: { a: { b: 1 } } }, { body: { a: {} } }, 'a.b, not in the mock | a.b: the site has a number and the mock nothing'],
    ['a key the site lacks', { body: { a: {} } }, { body: { a: { b: 'x' } } }, 'a.b, not in the site | a.b: the site has nothing and the mock a string'],
    ['a key every object inherits, which the mock lacks', { body: JSON.parse('{"__proto__":{}}') }, { body: {} }, '__proto__, not in the mock | __proto__: the site has an object and the mock nothing'],
    ['a key every object inherits, which the site lacks', { body: {} }, { body: JSON.parse('{"__proto__":{}}') }, '__proto__, not in the site | __proto__: the site has nothing and the mock an object'],
    ['another kind', { body: { a: null } }, { body: { a: [1] } }, 'a, null to array | a: the site has null and the mock an array'],
    ['an object where a list was', { body: { a: [] } }, { body: { a: {} } }, 'a, array to object | a: the site has an array and the mock an object'],
    ['a field of a resource in a list, with its type', { body: page('One') }, { body: page('Two') }, 'data[].attributes.title of node--page, another string | data[0].attributes.title of node--page: the mock has another string'],
    ['another length', { body: { data: [1, 2] } }, { body: { data: [1] } }, 'data, another length | data: the site has 2 and the mock 1'],
    ['an id in the path, which is not printed', { body: { '3f0c2a8e-6b1d-4c7e-9a52-1d2e3f4a5b6c': { 'sam@planted.test': 1 } } }, { body: { '3f0c2a8e-6b1d-4c7e-9a52-1d2e3f4a5b6c': { 'sam@planted.test': 2 } } }, '<id>.<key>, another number | <id>.<key>: the mock has another number'],
    ['a telephone number for a key, which is not printed', { body: { '0412555010': { a: 1 } } }, { body: { '0412555010': { a: 2 } } }, '<key>.a, another number | <key>.a: the mock has another number'],
    ['a telephone number for a type, which is not printed', { body: { a: { type: '0412555010', id: 'x', n: 1 }, b: 1 } }, { body: { a: { type: '0412555010', id: 'x', n: 2 }, b: 1 } }, 'a.n, another number | a.n: the mock has another number'],
    ['a type that is an id, which is not printed', { body: { type: '3f0c2a8e-6b1d-4c7e-9a52-1d2e3f4a5b6c', id: 'x', n: 1 } }, { body: { type: '3f0c2a8e-6b1d-4c7e-9a52-1d2e3f4a5b6c', id: 'x', n: 2 } }, 'n, another number | n: the mock has another number'],
    ['a whole body', { body: { a: 1 } }, { body: 'text' }, 'the body, object to string | the body: the site has an object and the mock a string'],
    ['omitted links, whose keys are salted', { body: { meta: { omitted: { links: { help: {}, 'item--a': { href: '/1' } } } } } }, { body: { meta: { omitted: { links: { help: {}, 'item--b': { href: '/1' } } } } } }, 'match'],
    ['omitted links that the mock does not have, as the only `meta`', { body: { data: [], meta: omitted('/1') } }, { body: { data: [] } }, 'match'],
    ['omitted links that the mock does not have, in an empty `meta`', { body: { data: [], meta: omitted('/1') } }, { body: { data: [], meta: {} } }, 'match'],
    ['omitted links that the mock does not have, next to a count it has', { body: { meta: { ...omitted('/1'), count: 1 } } }, { body: { meta: { count: 1 } } }, 'match'],
    ['omitted links that the mock does not have, next to a count it lacks', { body: { meta: { ...omitted('/1'), count: 1 } } }, { body: {} }, 'meta, not in the mock | meta: the site has an object and the mock nothing'],
    ['other omitted links', { body: { meta: omitted('/1') } }, { body: { meta: omitted('/2') } }, 'meta.omitted.links.items[], another string | meta.omitted.links.items[0]: the mock has another string'],
    ['omitted links that the site does not have', { body: {} }, { body: { meta: omitted('/1') } }, 'meta, not in the site | meta: the site has nothing and the mock an object'],
    ['a `meta` that is no object', { body: { meta: null } }, { body: { meta: null } }, 'match'],
    ['the language', { headers: HTTP }, { headers: { ...HTTP, 'content-language': 'es' } }, 'the header content-language | the header content-language: `en` from the site and `es` from the mock'],
    ['how long a cache may keep it', { headers: HTTP }, { headers: { ...HTTP, 'cache-control': 'private' } }, 'the header cache-control | the header cache-control: `max-age=60, public` from the site and `private` from the mock'],
    ['what a cache has to tell apart', { headers: HTTP }, { headers: { ...HTTP, vary: 'Cookie' } }, 'the header vary | the header vary: `Cookie, X-Consumer-ID` from the site and `Cookie` from the mock'],
    ['`vary` in another order', { headers: HTTP }, { headers: { ...HTTP, vary: 'x-consumer-id, Cookie, cookie' } }, 'match'],
    ['a `vary` that the site did not send', { headers: { 'cache-control': 'private' } }, { headers: { 'cache-control': 'private', vary: 'Cookie' } }, 'the header vary | the header vary: none from the site and `Cookie` from the mock'],
    ['a header the recording did not keep', {}, { headers: HTTP }, 'match'],
    ['the status, before the body', { status: 200, body: { a: 1 } }, { status: 403, body: {} }, 'status, 200 to 403 | status: the site answered 200 and the mock 403'],
    ['an account the snapshot does not have', { as: 'bob' }, {}, 'the account | the snapshot has no account of that name'],
    ['an account it has', { as: 'ann' }, {}, 'match'],
    ['a mock that fails', {}, new Error('hush'), 'the mock failed | the mock failed at this request'],
  ])('has %s', (_, site, mock, expected) => { expect(first(site, mock)).toBe(expected) })

  it('asks as the account of a request, and as a visitor without one', () => {
    const asked: unknown[] = []
    replay({ handle: (...given) => { asked.push(given); return { status: 200, headers: {}, body: '' } }, tokenFor: () => ({ access: 'given' }) }, [read('/a', 200, ''), read('/b', 200, '', { as: 'ann' })], MANIFEST)
    expect(asked).toEqual([['GET', '/a', {}], ['GET', '/b', { authorization: 'Bearer given' }]])
  })
})

describe('a snapshot that `record` wrote', () => {
  const page = (id: string, nid: number, status = true) => resource('node--page', id, { drupal_internal__nid: nid, title: `Page ${nid}`, status })
  const site: Site = { types: { 'node--page': [row('node--page', 'a', { drupal_internal__nid: 1, title: 'Page 1', status: true }), { resource: page('b', 2, false), visitor: 'none' }] }, rest: { status: 404, body: { message: 'No route.' } } }

  it('is replayed as the visitor its requests were asked as, at the administrator\'s level too', async () => {
    for (const visitor of [true, false]) {
      const { code, folder, reads } = await recordSiteOf(site, {}, { visitor, requests: ['/jsonapi/node/page/b', '/jsonapi/node/page'] })
      expect(code).toBe(0)
      expect(reads().map(({ status }) => status)).toEqual([403, 200])
      const { out } = await runOn('verify', join(folder, 'dump'))
      // The status of a draft is the visitor's. An answer of the administrator would be a 200, and a mismatch. The list is
      // one, as the site of this test sends no `jsonapi` member.
      expect(out.slice(0, 6)).toEqual([
        'Recorded requests: 2', 'Answered as the site did: 1', 'Not answered as the site did: 1', '  jsonapi, not in the site: 1',
        'GET /jsonapi/node/page', '  jsonapi: the site has nothing and the mock an object',
      ])
    }
  })
})
