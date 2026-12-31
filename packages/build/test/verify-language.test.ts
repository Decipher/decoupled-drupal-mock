/** What `verify` makes of an empty list whose links the site gave under the prefix of another language. */

import { fileURLToPath } from 'node:url'
import { createDrupal } from 'decoupled-drupal-mock'
import { loadDump } from 'decoupled-drupal-mock/node'
import { describe, expect, it } from 'vitest'
import { replay } from '../src/compare/replay'
import type { RecordedRead } from '../src/compare/answers'
import { finished, runOn } from './finished'

const preset = loadDump(fileURLToPath(new URL('../../../presets/umami/dump', import.meta.url)))
const ORIGIN = 'https://drupal.invalid'
const PATH = '/jsonapi/node/page'
const JSONAPI = { 'content-type': 'application/vnd.api+json' }
const site = { origin: ORIGIN, languages: { en: '', es: 'es', fr: 'fr' }, defaultLanguage: 'en' }

/** An empty second page of a list, with its links under a prefix. */
const emptyPage = (prefix: string, more: Record<string, unknown> = {}) => {
  const href = (offset: number): string => `${ORIGIN}${prefix}${PATH}?page%5Boffset%5D=${offset}`
  return { data: [] as unknown[], links: { first: { href: href(0) }, prev: { href: href(0) }, self: { href: href(7) } }, ...more }
}

/** Replays one request against a mock that answers as told. */
const outcome = (read: Partial<RecordedRead>, mockBody: unknown, given: Parameters<typeof replay>[2] = site, headers: Record<string, string> = {}) => {
  const { matched, inOtherLanguage, mismatches } = replay({ handle: () => ({ status: 200, headers, body: mockBody }), tokenFor: () => ({ access: 'given' }) }, [{ request: `/es${PATH}?page%5Boffset%5D=7`, status: 200, headers: {}, body: emptyPage(''), ...read }], given)
  return matched ? 'match' : inOtherLanguage ? 'other language' : mismatches[0]!.kind
}

describe('an empty list with its links in another language', () => {
  it.each<[string, Partial<RecordedRead>, unknown]>([
    ['of the default one, which has no prefix', {}, emptyPage('/es')],
    ['of one with a prefix', { body: emptyPage('/fr') }, emptyPage('/es')],
    ['where the request has no prefix', { request: `${PATH}?page%5Boffset%5D=7`, body: emptyPage('/es') }, emptyPage('')],
    ['in one of its links alone', { body: { ...emptyPage('/es'), links: { ...emptyPage('/es').links, first: emptyPage('/fr').links.first } } }, emptyPage('/es')],
    ['with another link that is no address', { body: { ...emptyPage('/fr'), links: { ...emptyPage('/fr').links, next: null } } }, { ...emptyPage('/es'), links: { ...emptyPage('/es').links, next: null } }],
  ])('is told apart: %s', (_, read, mock) => { expect(outcome(read, mock)).toBe('other language') })

  it('is told apart for a site whose default language has a prefix', () => {
    const prefixed = { ...site, languages: { en: 'en', es: 'es' } }
    expect(outcome({ body: emptyPage('/en') }, emptyPage('/es'), prefixed)).toBe('other language')
    // The mock gives a request without a prefix links without one, and the prefix of its own language is no other language.
    expect(outcome({ request: PATH, body: emptyPage('/es') }, emptyPage(''), prefixed)).toBe('other language')
    expect(outcome({ request: PATH, body: emptyPage('/en') }, emptyPage(''), prefixed)).toBe('links.first.href, another string')
    // Nothing there is below no prefix, so such an address is of no language of the site.
    expect(outcome({}, emptyPage('/es'), prefixed)).toBe('links.first.href, another string')
  })

  it('is held against the links that the mock itself gives without a prefix', () => {
    const { manifest } = preset
    const [drupal, request] = [createDrupal(preset), '/jsonapi/node/article?filter[title]=No such title']
    drupal.rebase(manifest.origin)
    const { status, body } = drupal.handle('GET', request, {})
    const read = (prefix: string): RecordedRead => ({ request, status, headers: {}, body: JSON.parse(JSON.stringify(body).replaceAll(`${manifest.origin}/jsonapi`, `${manifest.origin}${prefix}/jsonapi`)) as unknown })
    expect(replay(drupal, [read(''), read('/es')], manifest)).toMatchObject({ matched: 1, inOtherLanguage: 1, mismatches: [] })
  })

  it.each([[{ en: '', a: 'a', b: 'a/b' }], [{ en: '', b: 'a/b', a: 'a' }]])('goes by the longest prefix of the request, whatever the order: %j', (languages) => {
    const request = `/a/b${PATH}?page%5Boffset%5D=7`
    expect(outcome({ request, body: emptyPage('/a') }, emptyPage('/a/b'), { ...site, languages })).toBe('other language')
  })

  const row = { type: 'node--page', id: 'a' }
  it.each<[string, Partial<RecordedRead>, unknown, string]>([
    ['the same language', { body: emptyPage('/es') }, emptyPage('/es'), 'match'],
    ['a list that has something', { body: emptyPage('', { data: [row] }) }, emptyPage('/es', { data: [row] }), 'links.first.href, another string'],
    ['no list', { body: emptyPage('', { data: null }) }, emptyPage('/es', { data: null }), 'links.first.href, another string'],
    ['a list that the mock has something in', {}, emptyPage('/es', { data: [row] }), 'data, another length'],
    ['a prefix that is no language of the site', { body: emptyPage('/de') }, emptyPage('/es'), 'links.first.href, another string'],
    ['a prefix that only starts as a language does', { body: emptyPage('/fresh') }, emptyPage('/es'), 'links.first.href, another string'],
    ['another host', { body: JSON.parse(JSON.stringify(emptyPage('')).replaceAll(ORIGIN, 'https://other.invalid')) }, emptyPage('/es'), 'links.first.href, another string'],
    ['another query as well', { body: { ...emptyPage(''), links: { ...emptyPage('').links, self: { href: `${ORIGIN}${PATH}` } } } }, emptyPage('/es'), 'links.first.href, another string'],
    ['a link the mock lacks', { body: { ...emptyPage(''), links: { ...emptyPage('').links, next: { href: `${ORIGIN}${PATH}` } } } }, emptyPage('/es'), 'links.first.href, another string'],
    ['an address elsewhere in the body', { body: emptyPage('/es', { meta: { href: `${ORIGIN}${PATH}` } }) }, emptyPage('/es', { meta: { href: `${ORIGIN}/es${PATH}` } }), 'meta.href, another string'],
    ['another header as well', { headers: { 'content-language': 'en' } }, emptyPage('/es'), 'links.first.href, another string'],
    ['an answer without links', { body: { data: [] } }, emptyPage('/es'), 'links, not in the site'],
    ['links of another kind', { body: { data: [], links: [] } }, { data: [], links: {} }, 'links, array to object'],
    ['a text', { body: 'text', status: 404 }, 'text', 'status, 404 to 200'],
  ])('is not taken for %s', (_, read, mock, kind) => { expect(outcome(read, mock, site, { 'content-language': 'es' })).toBe(kind) })
})

describe('the verify command, for such a list', () => {
  const LIST = `/es${PATH}?page%5Boffset%5D=7`
  const read = (prefix: string): RecordedRead => ({ request: LIST, status: 200, headers: JSONAPI, body: emptyPage(prefix) })
  const snapshot = (reads: RecordedRead[]) => finished({ 'recorded/routes.json.gz': { [`GET ${LIST}`]: { status: 200, headers: JSONAPI, body: emptyPage('/es') } } }, { origin: ORIGIN, languages: { en: '', es: 'es' }, defaultLanguage: 'en' }, { 'reads.json.gz': reads })
  const LINE = 'An empty list with its links in another language, as Drupal was seen to answer: 2'

  it('counts it apart, and exits 0 where nothing else differs', async () => {
    expect(await runOn('verify', snapshot([read('/es'), read(''), read('')]))).toMatchObject({ code: 0, err: [], out: ['Recorded requests: 3', 'Answered as the site did: 1', LINE] })
  })

  it('still exits 3 for another difference', async () => {
    const { code, out, err } = await runOn('verify', snapshot([read(''), read(''), read('/fr')]))
    expect(code).toBe(3)
    expect(err).toEqual(['1 of 3 recorded requests are not answered as the site did.'])
    expect(out).toEqual(['Recorded requests: 3', 'Answered as the site did: 0', LINE, 'Not answered as the site did: 1', '  links.first.href, another string: 1', `GET ${LIST}`, '  links.first.href: the mock has another string'])
  })
})
