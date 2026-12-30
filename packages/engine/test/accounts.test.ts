import { describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { createDrupal, createMock } from '../src'
import { loadDump } from '../src/load'
import type { Access, Document, Drupal, Dump, Resource } from '../src'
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

  it('names an account by its name at userinfo where it has no display name to read', () => {
    const resources = structuredClone(dump.resources)
    const own = resources.en!['user--user']!.find((user) => user.id === 'u-1')!
    const named = () => (ask(on(site({}, { resources })), '/oauth/userinfo', 'umami').body as unknown as { name: string }).name
    expect(named()).toBe('Umami')
    delete own.attributes!.display_name
    expect(named()).toBe('umami')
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

  it('is loaded from the preset\'s own file', () => {
    const { manifest, accounts } = site({ 'node--recipe': { visible: ['r-2'] } })
    const dir = mkdtempSync(join(tmpdir(), 'accounts-'))
    const bytes = gzipSync(Buffer.from(JSON.stringify(accounts)))
    writeFileSync(join(dir, 'accounts.json.gz'), bytes)
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ ...manifest, files: { 'accounts.json.gz': createHash('sha256').update(bytes).digest('hex') } }))
    expect(loadDump(dir).accounts).toEqual(accounts)
  })

  it('is all of a type its own language records nothing of, and the default language\'s where the build read no other', () => {
    const access = { en: { 'node--recipe': { visible: ['r-2'] } } }
    const spanish = (accounts: NonNullable<Dump['accounts']>) => ids(ask(on(site({}, { accounts })), '/es/jsonapi/node/recipe', 'umami').body)
    expect(spanish({ 'u-1': { ...access, es: {} } })).toEqual(['r-1', 'r-2', 'r-3'])
    expect(spanish({ 'u-1': access })).toEqual(['r-2'])
  })

  it('refuses a sort in every language, as the build asked in the default one alone', () => {
    const filters = { 'node--recipe': { refused: ['field_cooking_time'] } }
    const drupal = on(site({}, { filters, accounts: { 'u-1': { en: { 'node--recipe': { unsortable: ['field_cooking_time'] } }, es: { 'node--recipe': { hidden: ['status'] } } } } }))
    for (const prefix of ['', '/es']) expect(ask(drupal, `${prefix}/jsonapi/node/recipe?sort=field_cooking_time`, 'umami').status).toBe(403)
    // An account the build found nothing refused to may sort by it.
    expect(ask(on(site({}, { filters })), '/jsonapi/node/recipe?sort=field_cooking_time', 'umami').status).toBe(200)
  })

  it('refuses a relationship withheld on one resource, with the permission another\'s account wants', () => {
    const drupal = on(site({ 'user--user': { withheld: { 'u-1': ['roles'], 'u-admin': ['roles'] } }, 'node--recipe': { hidden: ['field_tags'] } }))
    const why = (path: string) => detail(ask(drupal, `/jsonapi/${path}`, 'umami').body)
    const bare = 'The current user is not allowed to view this relationship.'
    expect(why('user/user/u-admin/relationships/roles')).toBe(`${bare} The 'access user profiles' permission is required.`)
    expect(why('user/user/u-1/relationships/roles')).toBe(bare)
    expect(why('node/recipe/r-1/relationships/field_tags')).toBe(bare)
  })

  it('never opens a phantom, to an account the build recorded or to one it did not', () => {
    const drupal = on(site({}, { access: { en: { 'node--recipe': { phantom: ['r-2'] } } } }))
    for (const as of ['umami', 'admin']) {
      const answer = ask(drupal, '/jsonapi/node/recipe/r-2', as)
      expect(answer.status, as).toBe(403)
      expect(detail(answer.body), as).toBe('The current user is not allowed to GET the selected resource.')
    }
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

  it('is read by the account that writes it of a type it is refused, and nothing else of that type is', () => {
    const drupal = on(site({ 'node--page': { forbidden: true } }))
    const { id } = ask(drupal, '/jsonapi/node/page', 'umami', 'POST', { data: { type: 'node--page', attributes: { title: 'Mine' } } }).body.data as Resource
    expect(ask(drupal, `/jsonapi/node/page/${id}`, 'umami').status).toBe(200)
    expect(ask(drupal, '/jsonapi/node/page/p-1', 'umami').status).toBe(403)
    expect(ask(drupal, '/jsonapi/node/page', 'umami').status).toBe(403)
    drupal.reset()
    expect(ask(drupal, `/jsonapi/node/page/${id}`, 'umami').status).toBe(403)
  })

  it('is not read while it is a comment that waits for approval, except by who administers comments', () => {
    const roles = dump.resources.en!['user_role--user_role']!.map((role) => role.id === 'role-auth' ? { ...role, attributes: { ...role.attributes, permissions: ['access content', 'access comments', 'post comments'] } } : role)
    for (const access of [{}, { 'comment--comment': { visible: [] } }, { 'comment--comment': { forbidden: true } }] as Array<Record<string, Access>>) {
      const drupal = on(site(access, { resources: { ...dump.resources, en: { ...dump.resources.en!, 'user_role--user_role': roles, 'comment--comment': [] } } }))
      const post = (subject: string, more: object = {}) => ask(drupal, '/jsonapi/comment/comment', 'umami', 'POST', { data: { type: 'comment--comment', attributes: { subject }, ...more } })
      const waiting = post('Hello').body.data as Resource
      expect(waiting.attributes!.status).toBe(false)
      const path = `/jsonapi/comment/comment/${waiting.id}`
      const read = ask(drupal, path, 'umami')
      expect([read.status, detail(read.body)]).toEqual([403, "The current user is not allowed to GET the selected resource. The 'access comments' permission is required and the comment must be published."])
      expect(ask(drupal, path).status).toBe(403)
      if (!access['comment--comment']?.forbidden) expect(ids(ask(drupal, '/jsonapi/comment/comment', 'umami').body)).toEqual([])
      expect(ids(ask(drupal, '/jsonapi/comment/comment', 'admin').body)).toEqual([waiting.id])
      // Nor is it served with a comment that names it.
      const answer = post('Answer', { relationships: { pid: { data: { type: 'comment--comment', id: waiting.id } } } }).body.data as Resource
      const approve = (id: string) => ask(drupal, `/jsonapi/comment/comment/${id}`, 'admin', 'PATCH', { data: { type: 'comment--comment', id, attributes: { status: true } } })
      expect(approve(answer.id).status).toBe(200)
      const included = () => (ask(drupal, `/jsonapi/comment/comment/${answer.id}?include=pid`, 'umami').body.included || []).map((resource) => resource.id)
      expect(included()).toEqual([])
      expect(approve(waiting.id).status).toBe(200)
      expect(included()).toEqual([waiting.id])
      expect(ask(drupal, path, 'umami').status).toBe(200)
    }
  })

  /** A site whose roles hold these permissions, with the second page's author able to write pages of their own. */
  const permitting = (permissions: Record<string, string[]>, access: Record<string, Access> = {}, more: Partial<Dump> = {}) => {
    const roles = dump.resources.en!['user_role--user_role']!.map((role) => {
      const held = permissions[String(role.attributes!.drupal_internal__id)]
      return held ? { ...role, attributes: { ...role.attributes, permissions: held } } : role
    })
    const reader: Resource = { type: 'user--user', id: 'u-2', attributes: { name: 'reader', drupal_internal__uid: 3 }, relationships: { roles: { data: [] } } }
    return on(site(access, { ...more, resources: { ...dump.resources, en: { ...dump.resources.en!, 'user_role--user_role': roles, 'user--user': [...dump.resources.en!['user--user']!, reader] } } }))
  }
  const draft = (drupal: Drupal, account = 'umami') => ask(drupal, '/jsonapi/node/page', account, 'POST', { data: { type: 'node--page', attributes: { title: 'Draft', status: false } } }).body.data as Resource
  const WRITES = ['create page content', 'administer nodes']

  it('is refused while it is an unpublished node, but to who may read one', () => {
    const drupal = permitting({ editor: WRITES })
    const { id } = draft(drupal)
    const path = `/jsonapi/node/page/${id}`
    // The one who wrote it holds no permission to read it, and the reader's account opens the whole dump.
    for (const account of [undefined, 'reader', 'umami']) {
      const read = ask(drupal, path, account)
      expect([account, read.status, detail(read.body)]).toEqual([account, 403, 'The current user is not allowed to GET the selected resource.'])
      expect(ask(drupal, `${path}/uid`, account).status).toBe(403)
      expect(ids(ask(drupal, '/jsonapi/node/page', account).body)).not.toContain(id)
      expect(ids(ask(drupal, `/jsonapi/node/page?filter[id]=${id}`, account).body)).toEqual([])
      expect(ids(ask(drupal, '/jsonapi/node/page?sort=-title', account).body)).not.toContain(id)
    }
    expect(ask(drupal, path, 'admin').status).toBe(200)
    expect(ids(ask(drupal, `/jsonapi/node/page?filter[id]=${id}`, 'admin').body)).toEqual([id])
    expect(ask(drupal, path, undefined, 'PATCH', { data: { type: 'node--page', id, attributes: { title: 'Mine' } } }).status).toBe(404)
  })

  it('is read as a draft by its author with the permission for their own, in every list', () => {
    const drupal = permitting({ authenticated: ['access content', 'view own unpublished content'], editor: WRITES })
    const { id } = draft(drupal)
    expect(ask(drupal, `/jsonapi/node/page/${id}`, 'umami').status).toBe(200)
    for (const query of ['', `?filter[id]=${id}`, '?sort=-title']) expect(ids(ask(drupal, `/jsonapi/node/page${query}`, 'umami').body)).toContain(id)
    expect(ask(drupal, `/jsonapi/node/page/${id}`, 'reader').status).toBe(403)
  })

  it('is read as a draft with the permission for any, but not found by a filter or a sort', () => {
    const drupal = permitting({ authenticated: ['access content', 'view any unpublished content'], editor: WRITES }, {}, { manifest: { ...dump.manifest, drupal: { ...dump.manifest.drupal, core: '11.5.1' } } })
    const { id } = draft(drupal)
    expect(ask(drupal, `/jsonapi/node/page/${id}`, 'reader').status).toBe(200)
    expect(ids(ask(drupal, '/jsonapi/node/page', 'reader').body)).toContain(id)
    expect(ids(ask(drupal, '/jsonapi/node/page?sort=-drupal_internal__nid', 'reader').body)).toContain(id)
    expect(ids(ask(drupal, `/jsonapi/node/page?filter[id]=${id}`, 'reader').body)).toEqual([])
    expect(ids(ask(drupal, '/jsonapi/node/page?sort=-title', 'reader').body)).not.toContain(id)
  })

  it('is refused as a draft to who may not read content at all', () => {
    const drupal = permitting({ authenticated: ['view own unpublished content', 'view any unpublished content'], editor: WRITES })
    const read = ask(drupal, `/jsonapi/node/page/${draft(drupal).id}`, 'umami')
    expect([read.status, detail(read.body)]).toEqual([403, "The current user is not allowed to GET the selected resource. The 'access content' permission is required."])
  })

  it('takes the numbers Drupal takes for a boolean, so none of them opens a draft', () => {
    const drupal = permitting({ editor: WRITES })
    const write = (method: string, path: string, attributes: object, id?: string) => ask(drupal, path, 'admin', method, { data: { type: 'node--page', ...(id ? { id } : {}), attributes } }).body.data as Resource
    for (const [given, stored] of [[0, false], ['0', false], [1, true], ['1', true]] as const) {
      const made = write('POST', '/jsonapi/node/page', { title: 'Numbered', status: given })
      const path = `/jsonapi/node/page/${made.id}`
      expect([given, made.attributes!.status, ask(drupal, path).status]).toEqual([given, stored, stored ? 200 : 403])
      const edited = write('PATCH', path, { status: stored ? '0' : 1 }, made.id)
      expect([given, edited.attributes!.status, ask(drupal, path).status]).toEqual([given, !stored, stored ? 403 : 200])
    }
  })

  it('takes them for the copy a contact message asks for, which no field configuration names', () => {
    const drupal = on({ ...dump, resources: { ...dump.resources, en: { ...dump.resources.en!, 'contact_message--feedback': [] } } })
    const copy = (attributes: object) => {
      const sent = ask(drupal, '/jsonapi/contact_message/feedback', 'admin', 'POST', { data: { type: 'contact_message--feedback', attributes: { subject: 'Hello', message: 'There', ...attributes } } })
      return [sent.status, (sent.body.data as Resource | undefined)?.attributes!.copy]
    }
    expect([1, '1', 0, '0', true].map((given) => copy({ copy: given }))).toEqual([[201, true], [201, true], [201, false], [201, false], [201, true]])
    expect(copy({})).toEqual([201, null])
  })

  it('leaves no gap in a filtered list, even for who administers nodes', () => {
    for (const core of ['11.2.3', '11.5.1']) {
      const drupal = permitting({ editor: WRITES }, {}, { manifest: { ...dump.manifest, drupal: { ...dump.manifest.drupal, core } } })
      draft(drupal)
      draft(drupal)
      const { body } = ask(drupal, '/jsonapi/node/page?filter[title]=Draft&page[limit]=1', 'umami')
      expect([core, ids(body), 'next' in body.links!]).toEqual([core, [], false])
    }
  })

  it('is read by everyone once it is published', () => {
    const drupal = permitting({ editor: WRITES })
    const { id } = draft(drupal)
    expect(ask(drupal, `/jsonapi/node/page/${id}`, 'admin', 'PATCH', { data: { type: 'node--page', id, attributes: { status: true } } }).status).toBe(200)
    expect(ask(drupal, `/jsonapi/node/page/${id}`).status).toBe(200)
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

  it('is read in every language that falls back to the one an extension adds it in, and in no other', () => {
    const visible = { 'node--recipe': { visible: ['r-2'] } }
    const added = (langcode: string) => {
      const fixture: Resource = { type: 'node--recipe', id: 'r-9', attributes: { title: 'Soda bread' } }
      const mock = createMock(site({}, { accounts: { 'u-1': { en: visible, es: visible } } }), { baseUrl: 'https://drupal.test', extensions: [{ fixtures: { [langcode]: { 'node--recipe': [fixture] } } }] })
      return ['', '/es'].map((prefix) => ids(ask(mock, `${prefix}/jsonapi/node/recipe`, 'umami').body))
    }
    expect(added('en')).toEqual([['r-2', 'r-9'], ['r-2', 'r-9']])
    expect(added('es')).toEqual([['r-2'], ['r-2', 'r-9']])
  })

  it('is read in a language the build recorded nothing of the account in, for an extension\'s resource', () => {
    const fixture: Resource = { type: 'node--recipe', id: 'r-9', attributes: { title: 'Pan de soda' } }
    const built = site({ 'node--recipe': { visible: ['r-2'] } })
    const mock = createMock(built, { baseUrl: 'https://drupal.test', extensions: [{ fixtures: { es: { 'node--recipe': [fixture] } } }] })
    expect(ids(ask(mock, '/es/jsonapi/node/recipe', 'umami').body)).toEqual(['r-2', 'r-9'])
    expect(ids(ask(mock, '/jsonapi/node/recipe', 'umami').body)).toEqual(['r-2'])
  })

  it('is read of a type the account is refused, on its own, related and included, and nothing else of that type is', () => {
    const tag: Resource = { type: 'taxonomy_term--tags', id: 't-9', attributes: { name: 'Baking' } }
    const recipe: Resource = { type: 'node--recipe', id: 'r-9', attributes: { title: 'Soda bread' }, relationships: { field_tags: { data: [{ type: tag.type, id: tag.id }] } } }
    const built = site({ 'taxonomy_term--tags': { forbidden: true } })
    const mock = createMock(built, { baseUrl: 'https://drupal.test', extensions: [{ fixtures: { en: { 'taxonomy_term--tags': [tag], 'node--recipe': [recipe] } } }] })
    expect(ask(mock, '/jsonapi/taxonomy_term/tags/t-9', 'umami').status).toBe(200)
    expect(ids(ask(mock, '/jsonapi/node/recipe/r-9/field_tags', 'umami').body)).toEqual(['t-9'])
    expect(ask(mock, '/jsonapi/node/recipe/r-9?include=field_tags', 'umami').body.included?.map(({ id }) => id)).toEqual(['t-9'])
    expect(ask(mock, '/jsonapi/taxonomy_term/tags/t-1', 'umami').status).toBe(403)
    expect(ask(mock, '/jsonapi/taxonomy_term/tags', 'umami').status).toBe(403)
  })

  it('opens nothing of another type that has the same id', () => {
    const recipe: Resource = { type: 'node--recipe', id: 't-1', attributes: { title: 'Soda bread' } }
    const mock = createMock(site({ 'taxonomy_term--tags': { forbidden: true } }), { baseUrl: 'https://drupal.test', extensions: [{ fixtures: { en: { 'node--recipe': [recipe] } } }] })
    expect(ask(mock, '/jsonapi/node/recipe/t-1', 'umami').status).toBe(200)
    expect(ask(mock, '/jsonapi/taxonomy_term/tags/t-1', 'umami').status).toBe(403)
  })

  it('adds a type the preset has none of, which every account reads', () => {
    const fixture: Resource = { type: 'node--event', id: 'e-1', attributes: { title: 'Open day' } }
    const built = site({ 'node--recipe': { visible: ['r-2'] } })
    const mock = createMock(built, { baseUrl: 'https://drupal.test', extensions: [{ fixtures: { en: { 'node--event': [fixture] } } }] })
    expect(ids(ask(mock, '/jsonapi/node/event', 'umami').body)).toEqual(['e-1'])
  })

  it('opens everything to an account an overlay has no reading of', () => {
    const mock = createMock(site({ 'node--recipe': { visible: ['r-2'] } }), { baseUrl: 'https://drupal.test', extensions: [{ overlay: { removedAccounts: ['u-1'] } }] })
    expect(ids(ask(mock, '/jsonapi/node/recipe', 'umami').body)).toEqual(['r-1', 'r-2', 'r-3'])
  })

  it('takes an overlay\'s own reading of an account over the preset\'s', () => {
    const accounts = { 'u-1': { en: { 'node--recipe': { visible: ['r-3'] } } } }
    const mock = createMock(site({ 'node--recipe': { visible: ['r-2'] } }), { baseUrl: 'https://drupal.test', extensions: [{ overlay: { accounts } }] })
    expect(ids(ask(mock, '/jsonapi/node/recipe', 'umami').body)).toEqual(['r-3'])
  })
})

describe('an entity\'s own path, asked of the router', () => {
  const lookup = (drupal: Asked, path: string, as?: string) => ask(drupal, `/router/translate-path?path=${path}`, as)

  it('is a 404 that names the parameter when there is no such entity', () => {
    const drupal = on(site({}))
    expect(lookup(drupal, '/node/999')).toEqual({ status: 404, body: { message: 'The "node" parameter was not converted for the path "/node/{node}" (route name: "entity.node.canonical")' } })
    expect(lookup(drupal, '/user/999')).toEqual({ status: 404, body: { message: 'The "user" parameter was not converted for the path "/user/{user}" (route name: "entity.user.canonical")' } })
    expect(lookup(drupal, '/es/node/999').body).toEqual(lookup(drupal, '/node/999').body)
  })

  it('is a 403 to a reader who may not view it', () => {
    const refusal = { status: 403, body: { message: 'Access denied for entity.', details: 'This user does not have access to view the resolved entity. Please authenticate and try again.' } }
    const drupal = on(site({}, { access: { en: { 'user--user': { visible: [] }, 'node--recipe': { visible: ['r-1'], phantom: ['r-3'] } } } }))
    expect(lookup(drupal, '/user/1')).toEqual(refusal)
    expect(lookup(drupal, '/node/4')).toEqual(refusal)
    expect(lookup(drupal, '/node/5', 'admin')).toEqual(refusal)
  })

  it('is a 500 there on a site with the Druxt module, which loses the refusal', () => {
    const drupal = on(site({}, { manifest: { ...dump.manifest, drupal: { ...dump.manifest.drupal, modules: { decoupled_router: '2.1.0', druxt: '1.3.1' } } }, access: { en: { 'node--recipe': { visible: ['r-1'] } } } }))
    expect(lookup(drupal, '/node/4')).toEqual({ status: 500, body: { message: 'Unable to build route URL.', details: 'Some mandatory parameters are missing ("node") to generate a URL for route "entity.node.canonical".' } })
    expect(lookup(drupal, '/node/999').status).toBe(404)
  })

  it('says that it cannot resolve the path where the dump cannot tell: an entity the reader may view, a kind with no numbers, or a longer path', () => {
    const drupal = on(site({}))
    for (const path of ['/node/3', '/taxonomy/term/9', '/node/999/edit', '/node/add']) {
      expect(lookup(drupal, path), path).toMatchObject({ status: 404, body: { message: `Unable to resolve path ${path}.` } })
    }
  })

  it('finds an entity made since of a type the dump lists and holds none of', () => {
    const from = site({})
    const drupal = on({ ...from, index: { ...dump.index, en: { ...dump.index.en!, links: { ...dump.index.en!.links, 'node--article': { href: `${ORIGIN}/jsonapi/node/article` } } } } })
    const made = ask(drupal, '/jsonapi/node/article', 'admin', 'POST', { data: { type: 'node--article', attributes: { title: 'New' } } })
    expect(made.status).toBe(201)
    const path = `/node/${String((made.body.data as Resource).attributes!.drupal_internal__nid)}`
    expect(lookup(drupal, path, 'admin')).toMatchObject({ status: 404, body: { message: `Unable to resolve path ${path}.` } })
  })

  it('is not refused by a router the site has not installed', () => {
    const from = site({}, { access: { en: { 'user--user': { visible: [] } } } })
    const drupal = on({ ...from, manifest: { ...from.manifest, drupal: { ...from.manifest.drupal, modules: {} } } })
    expect(lookup(drupal, '/user/1')).toMatchObject({ status: 404, body: { message: 'Unable to resolve path /user/1.' } })
    expect(lookup(drupal, '/node/999')).toMatchObject({ status: 404, body: { message: 'Unable to resolve path /node/999.' } })
  })
})

describe('a reference to a revision that is no longer the default one', () => {
  const paragraph = (id: string, revision: number): Resource => ({ type: 'paragraph--text', id, attributes: { drupal_internal__revision_id: revision }, relationships: {} })
  const named = (id: string, revision: number) => ({ type: 'paragraph--text', id, meta: { target_revision_id: revision } })
  const resources = { ...dump.resources, en: {
    ...dump.resources.en,
    'paragraph--text': [paragraph('g-1', 11), paragraph('g-2', 22)],
    'node--page': [{ ...dump.resources.en!['node--page']![0]!, relationships: { field_parts: { data: [named('g-1', 11), named('g-2', 21)] }, field_part: { data: named('g-2', 21) } } }],
  } }
  const built = (modules: Record<string, string> = {}, more: Partial<Dump> = {}): Asked => {
    const from = site({}, { resources, access: { en: {} }, ...more })
    return on({ ...from, manifest: { ...from.manifest, drupal: { ...from.manifest.drupal, modules: { ...from.manifest.drupal.modules, ...modules } } } })
  }
  const included = (document: Document) => (document.included || []).map((resource) => resource.id)
  const omittedLinks = (document: Document) => Object.keys((document.meta?.omitted as { links: object } | undefined)?.links || {}).filter((key) => key !== 'help')

  it('is left out of a related route for all but an administrator, as Drupal loads the revision named', () => {
    const drupal = built()
    const visitor = ask(drupal, '/jsonapi/node/page/p-1/field_parts').body
    expect(ids(visitor)).toEqual(['g-1'])
    expect(omittedLinks(visitor)).toHaveLength(1)
    expect(ask(drupal, '/jsonapi/node/page/p-1/field_part').body.data).toBeNull()
    expect(ids(ask(drupal, '/jsonapi/node/page/p-1/field_parts', 'umami').body)).toEqual(['g-1'])
    expect(ids(ask(drupal, '/jsonapi/node/page/p-1/field_parts', 'admin').body)).toEqual(['g-1', 'g-2'])
  })

  it('is still included, as core includes the default revision, unless JSON:API Node Preview is installed', () => {
    const path = '/jsonapi/node/page/p-1?include=field_parts'
    expect(included(ask(built(), path).body)).toEqual(['g-1', 'g-2'])
    const previewed = built({ jsonapi_node_preview: '1.0.0-beta5' })
    expect(included(ask(previewed, path).body)).toEqual(['g-1'])
    expect(included(ask(previewed, path, 'admin').body)).toEqual(['g-1', 'g-2'])
  })

  it('is read by an administrator whose reading the build recorded', () => {
    const drupal = built({ jsonapi_node_preview: '1.0.0-beta5' }, { accounts: { 'u-admin': { en: {} } } })
    expect(ids(ask(drupal, '/jsonapi/node/page/p-1/field_parts', 'admin').body)).toEqual(['g-1', 'g-2'])
    expect(included(ask(drupal, '/jsonapi/node/page/p-1?include=field_parts', 'admin').body)).toEqual(['g-1', 'g-2'])
  })

  it('does not hide its target where another reference names the current one', () => {
    const page = resources.en['node--page'][0]!
    const twice = { ...resources, en: { ...resources.en, 'node--page': [{ ...page, relationships: { field_parts: { data: [named('g-2', 21), named('g-2', 22)] } } }] } }
    const related = ask(built({}, { resources: twice }), '/jsonapi/node/page/p-1/field_parts').body
    expect(ids(related)).toEqual(['g-2'])
    expect(omittedLinks(related)).toHaveLength(1)
  })
})

describe('a list from a site that doesn\'t name what it leaves out', () => {
  const quiet = (gaps: Record<string, number>, gapsById?: Record<string, number>, more: Partial<Dump> = {}): Asked => {
    const from = site({}, { access: { en: { 'node--recipe': { gaps, ...(gapsById ? { gapsById } : {}) } } }, ...more })
    return createDrupal({ ...from, manifest: { ...from.manifest, drupal: { ...dump.manifest.drupal, core: '11.5.1' } } }, { baseUrl: 'https://drupal.test' })
  }
  /** Every page of a list, as the ids on each. */
  const paged = (drupal: Asked, query: string, as?: string): string[][] => {
    const pages: string[][] = []
    for (let next: string | undefined = `/jsonapi/node/recipe?${query}`; next; ) {
      const { body } = ask(drupal, next, as)
      pages.push(ids(body))
      next = body.links?.next?.href.replace('https://drupal.test', '')
    }
    return pages
  }

  it('keeps the places of what is left out, for a visitor and for an administrator', () => {
    const drupal = quiet({ '': 1, 'r-1': 2, 'r-3': 1 })
    for (const as of [undefined, 'admin']) expect(paged(drupal, 'page[limit]=2', as), as).toEqual([['r-1'], [], ['r-2', 'r-3'], []])
    expect(ask(drupal, '/jsonapi/node/recipe?page[limit]=2').body.meta).toBeUndefined()
    expect(paged(drupal, '')).toEqual([['r-1', 'r-2', 'r-3']])
    expect(paged(drupal, 'page[limit]=2&include=field_tags')).toEqual([['r-1'], [], ['r-2', 'r-3'], []])
  })

  it('keeps them in a sort by number, either way, where the build found them in that order', () => {
    const drupal = quiet({ 'r-3': 3 }, { '': 1, 'r-1': 2 })
    expect(paged(drupal, 'page[limit]=2')).toEqual([['r-1', 'r-2'], ['r-3'], []])
    expect(paged(drupal, 'sort=drupal_internal__nid&page[limit]=2')).toEqual([['r-1'], [], ['r-2', 'r-3']])
    expect(paged(drupal, 'sort=-drupal_internal__nid&page[limit]=2')).toEqual([['r-3', 'r-2'], [], ['r-1']])
    expect(paged(quiet({ 'r-1': 2 }), 'sort=drupal_internal__nid&page[limit]=2')).toEqual([['r-1', 'r-2'], ['r-3']])
  })

  it('reads them by number where the site lists its resources in another order', () => {
    const [first, second, third] = dump.resources.en!['node--recipe']!
    const resources = { ...dump.resources, en: { ...dump.resources.en, 'node--recipe': [third!, second!, first!] } }
    const drupal = quiet({ 'r-3': 1 }, { 'r-1': 1 }, { resources })
    expect(paged(drupal, 'page[limit]=2')).toEqual([['r-3'], ['r-2', 'r-1']])
    expect(paged(drupal, 'sort=drupal_internal__nid&page[limit]=2')).toEqual([['r-1'], ['r-2', 'r-3']])
  })

  it('has none in a filtered list, or in another order', () => {
    const drupal = quiet({ '': 1, 'r-1': 2 }, { '': 1, 'r-1': 2 })
    expect(paged(drupal, 'filter[status]=1&page[limit]=2')).toEqual([['r-1', 'r-2'], ['r-3']])
    expect(paged(drupal, 'sort=title&page[limit]=2')).toEqual([['r-2', 'r-1'], ['r-3']])
    expect(paged(drupal, 'sort=id&page[limit]=2')).toEqual([['r-1', 'r-2'], ['r-3']])
  })

  it('has none where any part of the sort makes Drupal check access before it pages', () => {
    const drupal = quiet({}, { '': 1, 'r-1': 2 })
    for (const sort of ['drupal_internal__nid,title', '-drupal_internal__nid,title', 'title,drupal_internal__nid']) {
      const pages = paged(drupal, `sort=${sort}&page[limit]=2`)
      expect(pages.map((page) => page.length), sort).toEqual([2, 1])
    }
    // By number and UUID alone it pages first.
    expect(paged(drupal, 'sort=drupal_internal__nid,id&page[limit]=2')).toEqual([['r-1'], [], ['r-2', 'r-3']])
  })

  it('moves the places after a deleted resource to the one before it', () => {
    const drupal = quiet({ 'r-1': 1, 'r-2': 1 })
    expect(paged(drupal, 'page[limit]=2')).toEqual([['r-1'], ['r-2'], ['r-3']])
    const admin = { authorization: `Bearer ${drupal.tokenFor('admin').access}` }
    expect(drupal.handle('DELETE', 'https://drupal.test/jsonapi/node/recipe/r-2', admin).status).toBe(204)
    expect(paged(drupal, 'page[limit]=2')).toEqual([['r-1'], ['r-3']])
  })
})

describe('a list that failed on the site', () => {
  const failure = { status: 500, headers: { 'content-type': 'application/vnd.api+json' }, body: { errors: [{ title: 'Internal Server Error', status: '500', detail: 'A plugin was not found.', links: { via: { href: `${ORIGIN}/jsonapi/node/recipe` } } }] } }
  const drupal = on(site({}, { access: { en: {} }, recorded: { ...dump.recorded, 'GET /jsonapi/node/recipe': failure } }))

  it('fails for any query and any reader, and names the request it answers', () => {
    for (const path of ['/jsonapi/node/recipe', '/jsonapi/node/recipe?page[limit]=1', '/jsonapi/node/recipe?filter[status]=1', '/jsonapi/node/recipe?sort=title', '/es/jsonapi/node/recipe']) {
      for (const as of [undefined, 'umami', 'admin']) {
        const { status, body } = ask(drupal, path, as)
        expect(status, path).toBe(500)
        const via = new URL((body.errors as unknown as Array<{ links: { via: { href: string } } }>)[0]!.links.via.href)
        expect(via.pathname, path).toBe(path.split('?')[0])
      }
    }
    const { body } = ask(drupal, '/jsonapi/node/recipe?sort=title')
    expect(body.errors![0]).toMatchObject({ detail: 'A plugin was not found.', links: { via: { href: 'https://drupal.test/jsonapi/node/recipe?sort=title' } } })
  })

  it('is listed for an account, or in a language, that the site did answer', () => {
    const answered = { status: 200, headers: failure.headers, body: { data: [] } }
    const asked = (more: Dump['recorded']) => on(site({}, { access: { en: {} }, recorded: { ...dump.recorded, 'GET /jsonapi/node/recipe': failure, ...more } }))
    const account = asked({ 'GET /jsonapi/node/recipe#u-1': answered })
    expect(ask(account, '/jsonapi/node/recipe?sort=title', 'umami').status).toBe(200)
    expect(ask(account, '/es/jsonapi/node/recipe?sort=title', 'umami').status).toBe(200)
    expect(ask(account, '/jsonapi/node/recipe?sort=title').status).toBe(500)
    const spanish = asked({ 'GET /es/jsonapi/node/recipe': answered })
    expect(ask(spanish, '/es/jsonapi/node/recipe?sort=title').status).toBe(200)
    expect(ask(spanish, '/jsonapi/node/recipe?sort=title').status).toBe(500)
  })

  it('keeps a failure that is no JSON:API document as it is', () => {
    const html = '<html><body>Service unavailable</body></html>'
    const bodies = [html, null, { errors: [{ title: 'Service Unavailable', status: '503' }] }]
    for (const body of bodies) {
      const down = on(site({}, { access: { en: {} }, recorded: { ...dump.recorded, 'GET /jsonapi/node/recipe': { status: 503, headers: { 'content-type': 'text/html' }, body } } }))
      expect(ask(down, '/jsonapi/node/recipe?sort=title')).toEqual({ status: 503, body })
    }
  })

  it('still refuses a filter that Drupal refuses before it reads the list, and answers one resource', () => {
    expect(ask(drupal, '/jsonapi/node/recipe?filter[nope]=1').status).toBe(400)
    expect(ask(drupal, '/jsonapi/node/recipe/r-1').status).toBe(200)
  })
})
