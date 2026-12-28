import { describe, expect, it } from 'vitest'
import { createDrupal, createMock } from '../src'
import type { Access, Document, Dump, Resource } from '../src'
import { dump, fieldConfigs, ORIGIN } from './dump'

/** A community in small: `umami` is a member whose reading the build recorded, and `admin` an account it did not. */
const site = (access: Record<string, Access>, more: Partial<Dump> = {}): Dump => ({
  ...dump,
  manifest: { ...dump.manifest, drupal: { ...dump.manifest.drupal, core: '11.5.1', jsonapiDebug: true } },
  access: { en: { 'node--recipe': { visible: ['r-1'] } } },
  accounts: { 'u-1': { en: access } },
  ...more,
})
type Asked = ReturnType<typeof createDrupal>
const ask = (drupal: Asked, path: string, as?: string, method = 'GET', body?: unknown) => {
  const answer = drupal.handle(method, `https://drupal.test${path}`, as ? { authorization: `Bearer ${drupal.tokenFor(as).access}` } : {}, body === undefined ? undefined : JSON.stringify(body))
  return { status: answer.status, body: answer.body as Document }
}
const on = (built: Dump) => createDrupal(built, { baseUrl: 'https://drupal.test', jsonapi: { debug: true } })
const ids = (document: Document): string[] => (document.data as Resource[]).map((resource) => resource.id)
const detail = (document: Document) => document.errors?.[0]?.detail

describe('what a signed-in account may read', () => {
  it('is what the build recorded of it, apart from a visitor and from an administrator', () => {
    const drupal = on(site({ 'node--recipe': { visible: ['r-1', 'r-2'] } }))
    expect(ids(ask(drupal, '/jsonapi/node/recipe').body)).toEqual(['r-1'])
    expect(ids(ask(drupal, '/jsonapi/node/recipe', 'umami').body)).toEqual(['r-1', 'r-2'])
    expect(ids(ask(drupal, '/jsonapi/node/recipe', 'admin').body)).toEqual(['r-1', 'r-2', 'r-3'])
    expect(ask(drupal, '/jsonapi/node/recipe/r-2', 'umami').status).toBe(200)
    expect(ask(drupal, '/jsonapi/node/recipe/r-3', 'umami').status).toBe(403)
    expect(ask(drupal, '/jsonapi/node/recipe/r-3', 'admin').status).toBe(200)
  })

  it('is the same for a cookie session as for a token', () => {
    const drupal = on(site({ 'node--recipe': { visible: ['r-2'] } }))
    const login = drupal.handle('POST', 'https://drupal.test/user/login?_format=json', {}, JSON.stringify({ name: 'umami', pass: 'secret' }))
    const cookie = login.headers['set-cookie']!.split(';')[0]!
    expect(ids(drupal.handle('GET', 'https://drupal.test/jsonapi/node/recipe', { cookie }).body as Document)).toEqual(['r-2'])
  })

  it('names no roles at sign-in to an account that may not read its own', () => {
    const login = (access: Record<string, Access>) => (on(site(access)).handle('POST', 'https://drupal.test/user/login?_format=json', {}, JSON.stringify({ name: 'umami', pass: 'secret' })).body as unknown as { current_user: object }).current_user
    expect(login({})).toMatchObject({ roles: ['authenticated', 'editor'] })
    expect(login({ 'user--user': { hidden: ['roles'] } })).not.toHaveProperty('roles')
    expect(login({ 'user--user': { withheld: { 'u-1': ['roles'] } } })).not.toHaveProperty('roles')
  })

  it('is everything in a dump that recorded no accounts, as before', () => {
    const { accounts: _accounts, ...before } = site({})
    expect(ids(ask(on(before), '/jsonapi/node/recipe', 'umami').body)).toEqual(['r-1', 'r-2', 'r-3'])
  })

  it('is left out before the list is paged, unless Drupal reads it into the page and omits it', () => {
    const queried = on(site({ 'node--recipe': { visible: ['r-2', 'r-3'] } }))
    expect(ids(ask(queried, '/jsonapi/node/recipe?page[limit]=1', 'umami').body)).toEqual(['r-2'])
    // r-1 is read into the page and omitted there. r-2 is left out by the query, so r-3 is in the page's second place.
    const both = ask(on(site({ 'node--recipe': { visible: ['r-3'], omitted: ['r-1'] } })), '/jsonapi/node/recipe?page[limit]=2', 'umami').body
    expect(ids(both)).toEqual(['r-3'])
    expect(Object.keys((both.meta!.omitted as { links: object }).links)).toHaveLength(2)
    // A sorted list leaves out both.
    const sorted = ask(on(site({ 'node--recipe': { visible: ['r-3'], omitted: ['r-1'] } })), '/jsonapi/node/recipe?sort=title&page[limit]=1', 'umami').body
    expect(ids(sorted)).toEqual(['r-3'])
    expect(sorted.meta).toBeUndefined()
    // But not of a type no filter finds anything of, which Drupal pages first.
    const unguarded = ask(on(site({ 'node--recipe': { visible: ['r-3'], omitted: ['r-1', 'r-2'], unfilterable: true } })), '/jsonapi/node/recipe?sort=title&page[limit]=2', 'umami').body
    expect(ids(unguarded).length + Object.keys((unguarded.meta!.omitted as { links: object }).links).length - 1).toBe(2)
  })

  it('holds for what a resource includes and relates to', () => {
    const drupal = on(site({ 'taxonomy_term--tags': { visible: ['t-2'] } }))
    const included = ask(drupal, '/jsonapi/node/recipe/r-1?include=field_tags', 'umami').body
    expect(included.included!.map((resource) => resource.id)).toEqual(['t-2'])
    expect(JSON.stringify(included.meta)).toContain('/taxonomy_term/tags/t-1')
    expect(ids(ask(drupal, '/jsonapi/node/recipe/r-1/field_tags', 'umami').body)).toEqual(['t-2'])
    expect(ids(ask(drupal, '/jsonapi/node/recipe/r-1/field_tags').body)).toEqual(['t-1', 't-2'])
    // The identifiers are the resource's own, whoever may read what they name.
    expect(ids(ask(drupal, '/jsonapi/node/recipe/r-1/relationships/field_tags', 'umami').body)).toEqual(['t-1', 't-2'])
  })

  it('refuses in the words Drupal gave this account, for one resource or for every one', () => {
    const said = (reason: string) => `The current user is not allowed to GET the selected resource. ${reason}`
    const some = on(site({ 'node--recipe': { visible: ['r-1'], refusals: { [said('Not a member.')]: ['r-2'] } } }))
    expect(detail(ask(some, '/jsonapi/node/recipe/r-2?include=field_tags', 'umami').body)).toBe(said('Not a member.'))
    expect(detail(ask(some, '/jsonapi/node/recipe/r-3', 'umami').body)).toBe('The current user is not allowed to GET the selected resource.')
    const every = on(site({ 'field_config--field_config': { visible: [], refusals: { [said('A permission is required.')]: [] } } }))
    for (const { id } of fieldConfigs) expect(detail(ask(every, `/jsonapi/field_config/field_config/${id}`, 'umami').body)).toBe(said('A permission is required.'))
  })

  it('hides a field on every resource, or on the ones it is withheld on', () => {
    const drupal = on(site({ 'user--user': { hidden: ['timezone'], withheld: { 'u-admin': ['mail', 'roles'] } } }))
    const fields = (id: string) => Object.keys((ask(drupal, `/jsonapi/user/user/${id}`, 'umami').body.data as Resource).attributes!)
    expect(fields('u-1')).toContain('mail')
    expect(fields('u-admin')).not.toContain('mail')
    expect(fields('u-1')).not.toContain('timezone')
    expect(ask(drupal, '/jsonapi/user/user/u-admin/roles', 'umami').status).toBe(403)
    expect(ask(drupal, '/jsonapi/user/user/u-1/roles', 'umami').status).toBe(200)
  })

  it('filters by the fields this account may, which a visitor may not', () => {
    const filters = { 'node--recipe': { refused: ['field_difficulty', 'field_cooking_time'] } }
    const drupal = on(site({ 'node--recipe': { unsortable: ['field_cooking_time'] } }, { filters }))
    expect(ask(drupal, '/jsonapi/node/recipe?filter[field_difficulty]=easy').status).toBe(403)
    expect(ids(ask(drupal, '/jsonapi/node/recipe?filter[field_difficulty]=easy', 'umami').body)).toEqual(['r-3'])
    expect(ask(drupal, '/jsonapi/node/recipe?sort=field_cooking_time', 'umami').status).toBe(403)
  })

  it('answers a filtered list with nothing on a type this account may not filter', () => {
    const drupal = on(site({ 'node--recipe': { unfilterable: true } }))
    expect(ids(ask(drupal, '/jsonapi/node/recipe?filter[status]=1', 'umami').body)).toEqual([])
    expect(ids(ask(drupal, '/jsonapi/node/recipe?filter[status]=1').body)).toEqual(['r-1'])
  })

  it('omits a phantom from an account\'s list as from a visitor\'s', () => {
    const drupal = on(site({}, { access: { en: { 'node--recipe': { phantom: ['r-2'] } } } }))
    expect(ids(ask(drupal, '/jsonapi/node/recipe', 'umami').body)).toEqual(['r-1', 'r-3'])
  })
})

describe('a recorded route asked for by an account', () => {
  const path = '/router/translate-path?path=/members'
  const key = 'GET /router/translate-path?path=%2Fmembers'
  const json = { 'content-type': 'application/json' }
  const refused = { status: 403, headers: json, body: { message: 'Access denied for entity.' } }
  const resolved = { status: 200, headers: json, body: { resolved: `${ORIGIN}/members` } }

  it('is its own answer where the build recorded one, and the visitor\'s where they are the same', () => {
    const drupal = on(site({}, { recorded: { ...dump.recorded, [key]: refused, [`${key}#u-1`]: resolved } }))
    expect(ask(drupal, path).status).toBe(403)
    expect(ask(drupal, path, 'umami')).toEqual({ status: 200, body: { resolved: 'https://drupal.test/members' } })
    expect(ask(drupal, '/router/translate-path?path=/about-umami', 'umami')).toEqual(ask(drupal, '/router/translate-path?path=/about-umami'))
  })

  it('is never a visitor\'s refusal, which says nothing of what an account may read', () => {
    const refusal = { status: 403, headers: { 'content-type': 'application/vnd.api+json' }, body: { errors: [{ title: 'Forbidden', status: '403' }] } }
    const drupal = on(site({ 'node--recipe': { visible: ['r-2'] } }, { recorded: { 'GET /jsonapi/node/recipe/r-2': refusal } }))
    expect(ask(drupal, '/jsonapi/node/recipe/r-2').status).toBe(403)
    expect(ask(drupal, '/jsonapi/node/recipe/r-2', 'umami').status).toBe(200)
  })

  it('filters the menu the account gets, not the visitor\'s', () => {
    const menu = (dump.recorded['GET /jsonapi/menu_items/main']!.body as { data: Resource[] })
    const own = { ...dump.recorded['GET /jsonapi/menu_items/main']!, body: { ...menu, data: menu.data.slice(0, 1) } }
    const drupal = on(site({}, { recorded: { ...dump.recorded, 'GET /jsonapi/menu_items/main#u-1': own } }))
    expect(ids(ask(drupal, '/jsonapi/menu_items/main?filter[enabled]=1', 'umami').body)).toEqual(['ml-1'])
    expect(ids(ask(drupal, '/jsonapi/menu_items/main?filter[enabled]=1').body)).toEqual(['ml-1', 'ml-2', 'ml-3'])
  })
})

describe('a refusal of a resource', () => {
  const said = 'The current user is not allowed to GET the selected resource. Not a member.'
  const drupal = on(site({ 'node--recipe': { visible: ['r-1'], refusals: { [said]: [] } } }))

  it('points at the data, and names the path without its query', () => {
    const [refused] = ask(drupal, '/jsonapi/node/recipe/r-2?include=field_tags', 'umami').body.errors!
    expect(refused).toMatchObject({ detail: said, source: { pointer: '/data' }, links: { via: { href: 'https://drupal.test/jsonapi/node/recipe/r-2' } } })
  })

  it('is one of the relationship, for the same reason, where one is asked for', () => {
    for (const path of ['field_tags', 'relationships/field_tags']) {
      const [refused] = ask(drupal, `/jsonapi/node/recipe/r-2/${path}`, 'umami').body.errors!
      expect(refused).toMatchObject({ detail: 'The current user is not allowed to view this relationship. Not a member.', links: { via: { href: `https://drupal.test/jsonapi/node/recipe/r-2/${path}` } } })
      expect(refused).not.toHaveProperty('source')
    }
  })
})

describe('a write to what the account may not read', () => {
  it('is refused, not missing, as it is for a visitor', () => {
    const drupal = on(site({ 'node--recipe': { visible: ['r-1'] } }))
    const change = { data: { type: 'node--recipe', id: 'r-3', attributes: { status: false } } }
    expect(ask(drupal, '/jsonapi/node/recipe/r-3', 'umami', 'PATCH', change).status).not.toBe(404)
    expect(ask(drupal, '/jsonapi/node/recipe/r-3', undefined, 'PATCH', change).status).toBe(404)
  })
})

describe('what no recording knows of', () => {
  it('is read by the account that writes it, until a reset', () => {
    const drupal = on(site({ 'node--page': { visible: ['p-1'] } }))
    const created = ask(drupal, '/jsonapi/node/page', 'umami', 'POST', { data: { type: 'node--page', attributes: { title: 'Mine' } } })
    expect(created.status).toBe(201)
    const { id } = created.body.data as Resource
    expect(ids(ask(drupal, '/jsonapi/node/page', 'umami').body)).toEqual(['p-1', id])
    expect(ask(drupal, `/jsonapi/node/page/${id}`, 'umami').status).toBe(200)
    drupal.reset()
    expect(ids(ask(drupal, '/jsonapi/node/page', 'umami').body)).toEqual(['p-1'])
  })

  it('is answered with the fields asked for, of those the account may read', () => {
    const drupal = on(site({ 'node--page': { visible: ['p-1'], hidden: ['status'] } }))
    const page = { data: { type: 'node--page', attributes: { title: 'Mine' } } }
    expect((ask(on(site({})), '/jsonapi/node/page', 'umami', 'POST', page).body.data as Resource).attributes).toHaveProperty('status')
    expect((ask(drupal, '/jsonapi/node/page', 'umami', 'POST', page).body.data as Resource).attributes).not.toHaveProperty('status')
    const { body } = ask(drupal, '/jsonapi/node/page?fields[node--page]=title', 'umami', 'POST', page)
    const made = body.data as Resource
    expect(Object.keys(made.attributes!)).toEqual(['title'])
    expect(body.links!.self!.href).toBe('https://drupal.test/jsonapi/node/page?fields%5Bnode--page%5D=title')
    expect(Object.keys(made.links!)).toEqual(['self', 'working-copy'])
  })

  it('is read by every account when an extension adds it', () => {
    const fixture: Resource = { type: 'node--recipe', id: 'r-9', attributes: { title: 'Soda bread' } }
    const built = site({ 'node--recipe': { visible: ['r-2'] } })
    const mock = createMock(built, { baseUrl: 'https://drupal.test', extensions: [{ fixtures: { en: { 'node--recipe': [fixture] } } }] })
    expect(ids(ask(mock, '/jsonapi/node/recipe', 'umami').body)).toEqual(['r-2', 'r-9'])
    expect(built.accounts!['u-1']!.en!['node--recipe']!.visible).toEqual(['r-2'])
  })

  it('takes an overlay\'s own reading of an account over the preset\'s', () => {
    const accounts = { 'u-1': { en: { 'node--recipe': { visible: ['r-3'] } } } }
    const mock = createMock(site({ 'node--recipe': { visible: ['r-2'] } }), { baseUrl: 'https://drupal.test', extensions: [{ overlay: { accounts } }] })
    expect(ids(ask(mock, '/jsonapi/node/recipe', 'umami').body)).toEqual(['r-3'])
  })
})
