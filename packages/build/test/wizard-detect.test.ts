/** What the wizard learns of a site: each fact against the answers a Drupal gives. */

import { afterEach, describe, expect, it } from 'vitest'
import { openClient, pathsOn } from '../src/record/context'
import { detectSite } from '../src/wizard/detect'
import { closeServers, lines, serve } from './serve'
import type { Answer } from './serve'
import { hiddenLanguages, index, inLanguage, LIST, listed, missing, oneLanguage, twoLanguages } from './wizard-site'

afterEach(closeServers)

const detect = async (answers: Record<string, Answer>) => {
  const { base, seen } = await serve(({ url }) => answers[url] ?? { status: 404, headers: { 'content-type': 'text/html' }, body: '<html>Not here</html>' })
  const found = await detectSite(openClient({ baseUrl: base, politeness: { askOnce: true } }, { mode: 'read-only', sleep: async () => undefined }), pathsOn(base))
  return { found, seen: lines(seen) }
}
const namesOf = ({ found }: Awaited<ReturnType<typeof detect>>) => found.modules.map(({ project }) => project)

describe('the types of a site', () => {
  it('are the ones its index lists', async () => {
    expect((await detect(oneLanguage(['node--page', 'user--user']))).found.links).toEqual({ 'node--page': '/jsonapi/node/page', 'user--user': '/jsonapi/user/user' })
  })

  it('are not the other links that a module adds to it', async () => {
    const links = { 'node--page': { href: '/jsonapi/node/page' }, 'menu_items--main': { href: '/jsonapi/menu_items/main', meta: { linkParams: { rel: ['menu_items'] } } }, 'log-out': { href: '/user/logout' } }
    expect((await detect({ ...oneLanguage([]), '/jsonapi': inLanguage('en', { body: { links } }) })).found.links).toEqual({ 'node--page': '/jsonapi/node/page' })
  })

  it.each<[string, Answer]>([
    ['a login page', { headers: { 'content-type': 'text/html' }, body: '<form>Sign in</form>' }],
    ['another API', { body: { hello: 'you' } }],
  ])('are not looked for on %s', async (_, answer) => {
    await expect(detect({ '/jsonapi': answer, [LIST]: answer })).rejects.toThrow('/jsonapi is not a JSON:API index')
  })

  it('are not looked for behind a redirect to another host', async () => {
    await expect(detect({ [LIST]: { status: 302, headers: { location: 'http://other.test/login' } } })).rejects.toThrow('a redirect to http://other.test')
  })
})

describe('the modules of a site', () => {
  it('are told by the names of its types', async () => {
    const result = await detect(oneLanguage(['consumer--consumer', 'oauth2_token--access_token', 'canvas_page--canvas_page', 'commerce_order--default', 'webform_submission--contact', 'paragraph--text']))
    expect(namesOf(result)).toEqual(['consumers', 'simple_oauth', 'canvas', 'commerce', 'webform', 'paragraphs'])
    expect(result.found.modules[3]).toEqual({ project: 'commerce', name: 'Commerce', how: 'the index lists commerce_order--default' })
  })

  it('are told by the routes that answer', async () => {
    const json = (body: unknown = {}): Answer => ({ headers: { 'content-type': 'application/json' }, body })
    const result = await detect({ ...oneLanguage(['node--page']), '/router/translate-path?path=/': json(), '/jsonapi/menu_items/main': json(), '/jsonapi/decoupled/settings': json(), '/canvas/content-api?requestUri=/': json() })
    expect(namesOf(result)).toEqual(['decoupled_router', 'jsonapi_menu_items', 'decoupled_settings', 'canvas'])
    expect(result.found.modules[0]!.how).toBe('/router/translate-path answered 200')
  })

  it('are there when the route refuses a visitor or has nothing for the path', async () => {
    const result = await detect({
      ...oneLanguage(['node--page']),
      // As Decoupled Router answers a path that nothing is at.
      '/router/translate-path?path=/': { status: 404, headers: { 'content-type': 'application/json' }, body: { message: 'Unable to resolve path /.', details: 'None of the available methods were able to find a match for this path.' } },
      // As JSON:API Menu Items answers for a menu the site does not have.
      '/jsonapi/menu_items/main': { status: 404, body: { errors: [{ status: '404', detail: 'The "menu" parameter was not converted for the path "/jsonapi/menu_items/{menu}" (route name: "jsonapi_menu_items.menu")' }] } },
      '/jsonapi/decoupled/settings': { status: 403, body: { errors: [{ status: '403' }] } },
      // As Canvas answers for a site without a front page.
      '/canvas/content-api?requestUri=/': { status: 404, headers: { 'content-type': 'application/problem+json' }, body: { type: 'about:blank', title: 'Not Found', status: 404 } },
    })
    expect(namesOf(result)).toEqual(['decoupled_router', 'jsonapi_menu_items', 'decoupled_settings', 'canvas'])
  })

  it('are not there when the route is a page or a JSON:API 404', async () => {
    const page: Answer = { headers: { 'content-type': 'text/html' }, body: '<html></html>' }
    const result = await detect({ ...oneLanguage(['node--page']), '/router/translate-path?path=/': page, '/jsonapi/menu_items/main': missing(), '/jsonapi/decoupled/settings': missing(), '/canvas/content-api?requestUri=/': { status: 404, body: {} } })
    expect(namesOf(result)).toEqual([])
  })

  it('are asked for under the prefix of the default language', async () => {
    const { seen } = await detect(twoLanguages(['node--page']))
    expect(seen).toContain('GET /en/jsonapi/menu_items/main')
    expect(seen).toContain('GET /en/router/translate-path?path=/')
  })

  it('are named by each thing that tells of them', async () => {
    const result = await detect({ ...oneLanguage(['canvas_page--canvas_page']), '/canvas/content-api?requestUri=/': { headers: { 'content-type': 'application/json' }, body: {} } })
    expect(result.found.modules).toEqual([
      { project: 'canvas', name: 'Canvas', how: 'the index lists canvas_page--canvas_page' },
      { project: 'canvas', name: 'Canvas Headless', how: '/canvas/content-api answered 200' },
    ])
  })
})

describe('the languages of a site', () => {
  it('are the ones it lists, each with its prefix, and a prefixed index is read before any other', async () => {
    const { found, seen } = await detect(twoLanguages(['node--page']))
    expect(found.languages).toEqual({ languages: { en: 'en', es: 'es' }, defaultLanguage: 'en', unplaced: [], hidden: false })
    // Drupal can cache the index without a prefix in the wrong language for the ones that have one.
    expect(seen).not.toContain('GET /jsonapi')
  })

  it('say when a visitor may not read the list', async () => {
    expect((await detect(hiddenLanguages(['node--page']))).found.languages).toEqual({ languages: { en: '' }, defaultLanguage: 'en', unplaced: [], hidden: true })
  })

  it('name one whose prefix is not its langcode', async () => {
    const { found } = await detect({ ...oneLanguage(['node--page']), [LIST]: listed(['en', 'pt-br']) })
    expect(found.languages).toMatchObject({ languages: { en: '' }, unplaced: ['pt-br'] })
  })

  it('are left open where no answer names one', async () => {
    const { found } = await detect({ '/jsonapi': { body: { links: { 'node--page': { href: '/jsonapi/node/page' } } } } })
    expect(found.languages).toBeUndefined()
    expect(found.links).toEqual({ 'node--page': '/jsonapi/node/page' })
  })

  it('stop the reading at an index that links outside its prefix', async () => {
    await expect(detect({ ...twoLanguages(['node--page']), '/es/jsonapi': index(['node--page'], 'es') })).rejects.toThrow('outside es')
  })
})

describe('the version of a site', () => {
  it('is the major one of the header', async () => {
    const { found, seen } = await detect(oneLanguage(['node--page']))
    expect(found.core).toEqual({ major: '11', how: 'the X-Generator header' })
    expect(seen).not.toContain('GET /')
  })

  it('is the one of the front page where no header has it', async () => {
    const quiet = { ...oneLanguage(['node--page']), '/jsonapi': inLanguage('en', { headers: { 'x-generator': '' }, body: { links: { 'node--page': null } } }) }
    const front = '<meta name="Generator" content="Drupal 10 (https://www.drupal.org)" />'
    const { found } = await detect({ ...quiet, '/': { headers: { 'content-type': 'text/html' }, body: front } })
    expect(found.core).toEqual({ major: '10', how: 'the Generator tag of the front page' })
    expect((await detect({ ...quiet, '/': { body: { no: 'page' } } })).found.core).toBeUndefined()
  })
})
