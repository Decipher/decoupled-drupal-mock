/** A config that says no more than the address of the site: what `record` learns by itself, and what it asks for. */

import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { recordSiteOf, resource, row } from './sanitize-site'
import type { Row } from './sanitize-site'
import type { Answer } from './serve'
import { closeServers } from './serve'

afterEach(closeServers)

const TYPE = 'configurable_language--configurable_language'
const LIST = '/jsonapi/configurable_language/configurable_language'
const types: Record<string, Row[]> = { 'node--page': [row('node--page', 'a')] }
const inLanguage = (langcode: string, answer: Answer): Answer => ({ ...answer, headers: { 'content-language': langcode, 'cache-control': 'max-age=60, public', ...answer.headers } })
const missing = (langcode: string): Answer => inLanguage(langcode, { status: 404, body: { errors: [{ status: '404' }] } })
/** An index with one type, under a prefix. */
const index = (langcode: string, lang = ''): Answer => inLanguage(langcode, { body: { links: { 'node--page': { href: `${lang}/jsonapi/node/page` } } } })
/** The list of the languages, with the two that Drupal locks, each linked under the prefix of the default one. */
const list = (codes: string[], lang = ''): Answer => inLanguage(codes[0]!, { body: { data: [...codes, 'und', 'zxx'].map((code) => ({ ...resource(TYPE, `u-${code}`, { drupal_internal__id: code, locked: code === 'und' || code === 'zxx' }), links: { self: { href: `${lang}${LIST}/u-${code}` } } })) } })

const run = (more: Record<string, Answer>, config: Record<string, unknown> = {}, options: Parameters<typeof recordSiteOf>[2] = {}) =>
  recordSiteOf({ types, more }, { languages: undefined, defaultLanguage: undefined, ...config }, { visitor: true, ...options })
const languagesOf = ({ manifest }: Awaited<ReturnType<typeof run>>) => {
  const { languages, defaultLanguage } = manifest()
  return { languages, defaultLanguage }
}

describe('the languages of a site that the config does not name', () => {
  it('are one without a prefix where the site has no language module', async () => {
    const recording = await run({ [LIST]: missing('de'), '/jsonapi': index('de') })
    expect(recording.code, recording.out.join('\n')).toBe(0)
    expect(languagesOf(recording)).toEqual({ languages: { de: '' }, defaultLanguage: 'de' })
    expect(recording.out).toContain('Languages, as the site has them: de (no prefix). The default is de.')
    expect(recording.resources('node--page', 'de')).toHaveLength(1)
  })

  it('are the ones the site lists, with the default first, and without the locked ones', async () => {
    const site = { [LIST]: list(['es', 'en']), '/jsonapi': index('es'), '/en/jsonapi': index('en', '/en'), '/en/jsonapi/node/page?page%5Blimit%5D=50': inLanguage('en', { body: { data: [] } }) }
    const recording = await run(site)
    expect(recording.code, recording.out.join('\n')).toBe(0)
    expect(Object.entries(languagesOf(recording).languages)).toEqual([['es', ''], ['en', 'en']])
    expect(languagesOf(recording).defaultLanguage).toBe('es')
  })

  it('have the prefix the default one is linked under', async () => {
    const recording = await run({ [LIST]: list(['es'], '/es'), '/es/jsonapi': index('es', '/es') })
    expect(languagesOf(recording)).toEqual({ languages: { es: 'es' }, defaultLanguage: 'es' })
  })

  it('are read with the token where a visitor may not read them', async () => {
    // The visitor asks first, and gets an empty list.
    const answers = [inLanguage('es', { body: { data: [] } })]
    const site = { get [LIST]() { return answers.shift() ?? list(['es'], '/es') }, '/es/jsonapi': index('es', '/es') }
    const recording = await run(site, {}, { visitor: false })
    expect(languagesOf(recording)).toEqual({ languages: { es: 'es' }, defaultLanguage: 'es' })
    expect(recording.seen.filter(({ url }) => url === LIST).map(({ headers }) => headers.authorization)).toEqual([undefined, 'Bearer given'])
  })

  it('are the default one alone where nobody may read the list, which is said', async () => {
    const recording = await run({ [LIST]: inLanguage('en', { body: { data: [] } }), '/jsonapi': index('en'), '/en/jsonapi': missing('en') })
    expect(languagesOf(recording)).toEqual({ languages: { en: '' }, defaultLanguage: 'en' })
    expect(recording.out).toContain('The site has a list of languages that this reader may not read, so only en is recorded. Name the others in `languages`, with it.')
  })

  it('are the default one alone where a visitor is refused the list', async () => {
    const recording = await run({ [LIST]: inLanguage('en', { status: 403, body: { errors: [{ status: '403' }] } }), '/jsonapi': index('en'), '/en/jsonapi': missing('en') })
    expect(languagesOf(recording)).toEqual({ languages: { en: '' }, defaultLanguage: 'en' })
    expect(recording.out.join()).toContain('that this reader may not read, so only en is recorded')
  })

  it('are read from every page of the list, as the one who may read it', async () => {
    const second = `${LIST}?page%5Boffset%5D=50&page%5Blimit%5D=50`
    const first = list(['es'], '/es')
    const paged = { ...first, body: { ...first.body as object, links: { next: { href: `/es${second}` } } } }
    const answers = [inLanguage('es', { body: { data: [] } })]
    const site = { get [LIST]() { return answers.shift() ?? paged }, [`/es${second}`]: list(['fr']), '/es/jsonapi': index('es', '/es'), '/fr/jsonapi': index('fr', '/fr'), '/fr/jsonapi/node/page?page%5Blimit%5D=50': inLanguage('fr', { body: { data: [] } }) }
    const recording = await run(site, {}, { visitor: false })
    expect(recording.code, recording.out.join('\n')).toBe(0)
    expect(languagesOf(recording).languages).toEqual({ es: 'es', fr: 'fr' })
    expect(recording.seen.filter(({ url }) => url === `/es${second}`).map(({ headers }) => headers.authorization)).toEqual(['Bearer given'])
  })

  it.each<[string, Record<string, Answer>, string]>([
    ['the list fails', { [LIST]: inLanguage('en', { status: 500, body: {} }) }, `GET ${LIST} answered 500`],
    ['the list is none', { [LIST]: inLanguage('en', { body: { data: null } }) }, `GET ${LIST} answered 200 with no list`],
    ['a later page is refused', { [LIST]: { ...list(['en']), body: { ...list(['en']).body as object, links: { next: { href: `${LIST}?page=2` } } } }, [`${LIST}?page=2`]: { status: 403, body: {} } }, `GET ${LIST}?page=2 answered 403`],
    ['a page links back to one before it', { [LIST]: { ...list(['en']), body: { ...list(['en']).body as object, links: { next: { href: LIST } } } } }, `GET ${LIST} links back to a page that was read`],
  ])('stop the run where %s', async (_, more, why) => {
    const { code, out } = await run({ '/jsonapi': index('en'), '/en/jsonapi': missing('en'), ...more })
    expect(code).toBe(2)
    expect(out.join('\n')).toContain(`${why}, so the languages of the site are not known.`)
  })

  it('stop the run where the list fails for the token alone', async () => {
    const answers = [inLanguage('es', { body: { data: [] } })]
    const { code, out } = await run({ get [LIST]() { return answers.shift() ?? { status: 502, body: {} } }, '/jsonapi': index('es') }, {}, { visitor: false })
    expect(code).toBe(2)
    expect(out.join('\n')).toContain(`GET ${LIST} answered 502`)
  })

  it('are printed by a plan too', async () => {
    const { out } = await run({ [LIST]: missing('de'), '/jsonapi': index('de') }, {}, { flags: ['--plan'] })
    expect(out).toContain('Languages: de')
  })

  it('leave out the skipped paths below their prefixes', async () => {
    const recording = await run({ [LIST]: list(['es'], '/es'), '/es/jsonapi': index('es', '/es') }, { politeness: { skipPaths: ['/router'] } })
    expect(recording.code).toBe(0)
    expect(recording.lines().filter((line) => line.includes('/es/router'))).toEqual([])
  })

  it.each<[string, Record<string, Answer>, string]>([
    ['a prefix is not the langcode', { [LIST]: list(['en', 'pt-br']), '/pt-br/jsonapi': missing('en') }, '/pt-br/jsonapi does not answer in pt-br, so the prefix of that language is not known.'],
    ['no answer names a language', { [LIST]: { status: 404, body: {} } }, `${LIST} does not say which language it is in, so the languages of the site are not known.`],
  ])('stop the run where %s', async (_, more, why) => {
    const { code, out } = await run(more)
    expect(code).toBe(1)
    expect(out.join('\n')).toContain(`${why} Give each langcode and its URL prefix as \`languages\`, and one of them as \`defaultLanguage\`, such as "languages": { "en": "", "es": "es" }, "defaultLanguage": "en".`)
  })

  it('stop the run where the site leads to another host', async () => {
    const { out } = await run({ [LIST]: { status: 302, headers: { location: 'http://other.test/' } } })
    expect(out.join('\n')).toContain('a redirect to http://other.test, which is not the address in `site`')
  })
})

describe('a config with a part of the languages', () => {
  it('has the one it names as the default', async () => {
    const { code, lines, manifest } = await run({}, { languages: { en: '' } })
    expect([code, manifest().defaultLanguage]).toEqual([0, 'en'])
    expect(lines().filter((line) => line.includes(LIST))).toEqual([])
  })

  it('has the default that the site answers in, when that is one of them', async () => {
    const site = { [LIST]: missing('es'), '/es/jsonapi': index('es', '/es') }
    expect((await run(site, { languages: { en: '', es: 'es' } })).manifest().defaultLanguage).toBe('es')
    const { code, out } = await run({ [LIST]: missing('de') }, { languages: { en: '', es: 'es' } })
    expect(code).toBe(1)
    expect(out.join('\n')).toContain('The site answers in de, which `languages` does not have. Add it there, or give `defaultLanguage`.')
  })

  it('keeps the default it names', async () => {
    const recording = await run({ [LIST]: list(['es', 'en']), '/jsonapi': index('es'), '/en/jsonapi': index('en', '/en'), '/en/jsonapi/node/page?page%5Blimit%5D=50': inLanguage('en', { body: { data: [] } }) }, { defaultLanguage: 'en' })
    expect(languagesOf(recording)).toEqual({ languages: { en: 'en', es: '' }, defaultLanguage: 'en' })
  })
})

describe('what a site runs, where the config does not say', () => {
  const known = { languages: { en: '' }, defaultLanguage: 'en' }

  it('has an unknown profile', async () => {
    expect((await run({}, { ...known, drupal: { core: '11.5.1', modules: {} } })).manifest().drupal).toEqual({ core: '11.5.1', modules: {}, profile: 'unknown' })
  })

  it('is read from composer with no `drupal` at all', async () => {
    const composerDir = join(mkdtempSync(join(tmpdir(), 'composer-')), 'site')
    mkdirSync(composerDir)
    writeFileSync(join(composerDir, 'composer.json'), '{}')
    writeFileSync(join(composerDir, 'composer.lock'), JSON.stringify({ packages: [{ name: 'drupal/core', version: '11.5.1' }] }))
    expect((await run({}, { ...known, composerDir, drupal: undefined })).manifest().drupal).toEqual({ core: '11.5.1', modules: {}, profile: 'unknown' })
  })

  it.each([
    [undefined, '`drupal.core` or `drupal.modules`'],
    [{ profile: 'minimal', modules: {} }, '`drupal.core`'],
    [{ core: '11.5.1' }, '`drupal.modules`'],
  ])('is asked for before a request is sent, given %j', async (drupal, lacks) => {
    const { code, out, seen } = await run({}, { drupal })
    expect(code).toBe(1)
    expect(seen).toEqual([])
    const said = out.join('\n')
    expect(said).toContain(`The config has no ${lacks}, and no visitor can read what a site runs.`)
    expect(said).toContain('Add `composerDir`')
    expect(said).toContain('"drupal": { "core": "11.5.1", "modules": { "decoupled_router": "2.0.6" } }')
  })
})
