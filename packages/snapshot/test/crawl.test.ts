import { existsSync, mkdtempSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { afterEach, describe, expect, it } from 'vitest'
import { loadDump } from '../../engine/src/load'
import { crawl, passwordGrantInstalled } from '../src/crawl'
import type { Access, Dump, Manifest, Recorded } from 'decoupled-drupal-mock'

type Answer = { status?: number, body: unknown, headers?: Record<string, string>, raw?: true }

/**
 * A Drupal small enough to read: a map of `path?query` to its answer, by whether the request carries a token. The token
 * endpoint gives every request a token, unless `token` answers its form.
 */
const drupal = (routes: (path: string, admin: boolean, headers?: Record<string, string | string[] | undefined>) => Answer | undefined, token?: (form: URLSearchParams) => Answer | undefined): Promise<{ server: Server, base: string }> => new Promise((resolve) => {
  const server = createServer((request, response) => {
    let form = ''
    request.on('data', (chunk) => { form += chunk })
    request.on('end', () => {
      const admin = !!request.headers.authorization
      const answer = request.url === '/oauth/token' ? (token?.(new URLSearchParams(form)) ?? { body: { access_token: 't' } }) : routes(request.url || '/', admin, request.headers)
      response.writeHead(answer?.status ?? (answer ? 200 : 404), { 'content-type': 'application/vnd.api+json', ...answer?.headers })
      response.end(answer?.raw ? String(answer.body) : JSON.stringify(answer?.body ?? {}))
    })
  })
  server.listen(0, '127.0.0.1', () => resolve({ server, base: `http://127.0.0.1:${(server.address() as { port: number }).port}` }))
})

const servers: Server[] = []
afterEach(() => { for (const server of servers.splice(0)) server.close() })

const LIMIT = '?page%5Blimit%5D=50'
const user = (id: string, name: string, extra: Record<string, unknown> = {}) => ({ type: 'user--user', id, attributes: { name, ...extra } })
const read = (out: string, file: string): unknown => JSON.parse((file.endsWith('.gz') ? gunzipSync(readFileSync(join(out, file))) : readFileSync(join(out, file))).toString('utf8'))

const build = async (routes: Parameters<typeof drupal>[0], options: Partial<Parameters<typeof crawl>[0]> = {}, out = mkdtempSync(join(tmpdir(), 'crawl-')), token?: Parameters<typeof drupal>[1]) => {
  const { server, base } = await drupal(routes, token)
  servers.push(server)
  const manifest = await crawl({ baseUrl: base, out, preset: 't', languages: { en: '' }, defaultLanguage: 'en', drupal: { core: '11', profile: 'x', modules: {} }, auth: { tokenUrl: `${base}/oauth/token`, clientId: 'c', clientSecret: 's' }, log: () => undefined, ...options })
  return { manifest, out, base }
}

const site = (users: { admin: unknown[], visitor: unknown[] }, more: Parameters<typeof drupal>[0] = () => undefined) => (path: string, admin: boolean): Answer | undefined => {
  if (path === '/jsonapi') return { body: { links: { self: { href: 'x' }, 'user--user': { href: 'http://elsewhere.test/jsonapi/user/user' } } } }
  if (path === `/jsonapi/user/user${LIMIT}`) return { body: { data: admin ? users.admin : users.visitor, links: {} } }
  return more(path, admin)
}

describe('the crawl', () => {
  it('follows an index link on another host, and records what a visitor may read by id and not by count', async () => {
    const { out } = await build(site({ admin: [user('a', 'a'), user('b', 'b')], visitor: [user('a', 'a'), user('c', 'c')] }))
    expect(read(out, 'resources/en/user--user.json.gz')).toHaveLength(2)
    expect((read(out, 'access/en.json.gz') as Record<string, { visible: string[] }>)['user--user']!.visible).toEqual(['a', 'c'])
  })

  it('records what Drupal answers a filter on each field: refused to a visitor, incomplete, failing or missing', async () => {
    const problem = (status: number, detail: string): Answer => ({ status, body: { errors: [{ status: String(status), detail }] } })
    const incomplete = (field: string, specifiers: string[]) => problem(400, `Invalid nested filtering. The field \`${field}\`, given in the path \`${field}\` is incomplete, it must end with one of the following specifiers: ${specifiers.map((name) => `\`${name}\``).join(', ')}.`)
    const account = { ...user('a', 'a', { mail: 'm', path: { alias: '/a' }, ghost: 1 }), relationships: { roles: { data: [] } } }
    const empty: Answer = { body: { data: [] } }
    // The answers by filter path. Only `mail` answers the build's token apart from a visitor.
    const answers = new Map<string, Answer>([
      ['id.decoupled_drupal_mock', problem(400, 'Invalid nested filtering. The property `decoupled_drupal_mock` does not exist.')],
      ['name', empty],
      ['mail', problem(403, 'The current user is not authorized to filter by the `mail` field, given in the path `mail`.')],
      ['roles', incomplete('roles', ['id', 'meta.drupal_internal__target_id'])],
      ['roles.id', empty],
      ['roles.meta.drupal_internal__target_id', problem(500, 'Invalid specifier \'drupal_internal__target_id\'')],
      ['path', incomplete('path', ['alias'])],
      ['path.alias', problem(500, '\'path\' not found')],
      ['ghost', problem(400, 'Invalid nested filtering. The field `ghost`, given in the path `ghost`, does not exist.')],
    ])
    const { out } = await build(site({ admin: [account], visitor: [account] }, (path, admin) => {
      const field = /^\/jsonapi\/user\/user\?filter%5B(.+)%5D=x$/.exec(path)?.[1]
      if (field === undefined) return undefined
      const name = decodeURIComponent(field)
      return admin && name === 'mail' ? empty : answers.get(name)
    }))
    expect(read(out, 'filters.json.gz')).toEqual({
      'user--user': {
        refused: ['mail'],
        specifiers: { roles: ['id', 'meta.drupal_internal__target_id'], path: ['alias'] },
        failures: { 'roles.meta.drupal_internal__target_id': 'Invalid specifier \'drupal_internal__target_id\'', 'path.alias': '\'path\' not found' },
        missing: ['ghost'],
      },
    })
  })

  it('reads a field as hidden when only an excluded resource shows it to the visitor', async () => {
    const { out } = await build(site({ admin: [user('a', 'a', { mail: 'm' }), user('x', 'x', { mail: 'n' })], visitor: [user('a', 'a'), user('x', 'x', { mail: 'n' })] }), { exclude: (resource) => resource.id === 'x' })
    expect((read(out, 'access/en.json.gz') as Record<string, { hidden: string[] }>)['user--user']!.hidden).toEqual(['mail'])
  })

  it('fails the build when a later page cannot be read, and leaves a refused type out', async () => {
    await expect(build((path) => {
      if (path === '/jsonapi') return { body: { links: { 'node--a': { href: '/jsonapi/node/a' } } } }
      if (path === `/jsonapi/node/a${LIMIT}`) return { body: { data: [], links: { next: { href: '/jsonapi/node/a?page=2' } } } }
      return path === '/jsonapi/node/a?page=2' ? { status: 500, body: {} } : undefined
    })).rejects.toThrow(/answered 500/)
    const { out } = await build((path) => {
      if (path === '/jsonapi') return { body: { links: { 'node--a': { href: '/jsonapi/node/a' } } } }
      return path === `/jsonapi/node/a${LIMIT}` ? { status: 403, body: {} } : undefined
    })
    expect(existsSync(join(out, 'resources/en/node--a.json.gz'))).toBe(false)
  })

  it('scrubs an excluded user from a recorded relationship', async () => {
    const { out: scrubbed } = await build((path) => {
      if (path === '/jsonapi') return { body: { links: { 'user--user': { href: '/jsonapi/user/user' } } } }
      if (path === `/jsonapi/user/user${LIMIT}`) return { body: { data: [user('x', 'x')], links: {} } }
      if (path.startsWith('/jsonapi/decoupled/settings')) return { body: { data: [{ type: 'node--a', id: 'n', relationships: { uid: { data: { type: 'user--user', id: 'x' } }, tags: { data: [{ type: 'user--user', id: 'x' }] } } }] } }
      return undefined
    }, { exclude: (resource) => resource.id === 'x' })
    const routes = read(scrubbed, 'recorded/routes.json.gz') as Record<string, { body: { data: Array<{ relationships: Record<string, { data: unknown }> }> } }>
    const relationships = routes['GET /jsonapi/decoupled/settings']!.body.data[0]!.relationships
    expect(relationships.uid!.data).toBeNull()
    expect(relationships.tags!.data).toEqual([])
  })

  it('records a session token as <token>, though its answer is the bare token', async () => {
    const oracleOut = mkdtempSync(join(tmpdir(), 'oracle-'))
    await build(site({ admin: [], visitor: [] }, (path) => (path === '/session/token' ? { body: 'a-real-csrf-token' } : undefined)), { oracleOut, writes: [{ name: 'csrf', as: 'anonymous', steps: [{ method: 'GET', path: '/session/token' }] }] })
    const recorded = read(oracleOut, 'writes.json.gz') as Array<{ answers: Array<{ body: unknown }> }>
    expect(recorded[0]!.answers[0]!.body).toBe('<token>')
    expect(JSON.stringify(recorded)).not.toContain('a-real-csrf-token')
  })

  it('records a session token as <token> among the reads too', async () => {
    const oracleOut = mkdtempSync(join(tmpdir(), 'oracle-'))
    await build(site({ admin: [], visitor: [] }, (path) => (path === '/session/token' ? { body: 'a-real-csrf-token' } : undefined)), { oracleOut, oracle: ['/session/token'] })
    const entries = read(oracleOut, 'reads.json.gz') as Array<{ request: string, body: unknown }>
    expect(entries.find((entry) => entry.request === '/session/token')!.body).toBe('<token>')
    expect(JSON.stringify(entries)).not.toContain('a-real-csrf-token')
  })

  it('resolves an oracle request by a type a module names, with hyphens or with no bundle', async () => {
    const oracleOut = mkdtempSync(join(tmpdir(), 'oracle-'))
    const collections: Record<string, unknown[]> = { '/jsonapi/product-variations/physical': [{ type: 'product-variation--physical', id: 'v-1' }], '/jsonapi/currencies': [{ type: 'currency', id: 'usd' }] }
    await build((path) => {
      if (path === '/jsonapi') return { body: { links: { 'product-variation--physical': { href: '/jsonapi/product-variations/physical' }, currency: { href: '/jsonapi/currencies' } } } }
      const data = collections[path.split('?')[0]!]
      return data ? { body: { data, links: {} } } : { body: {} }
    }, { oracleOut, oracle: ['/jsonapi/product-variations/physical/{product-variation--physical:0}', '/jsonapi/currencies/{currency:0}', '/jsonapi/currencies/{currency:1}'] })
    const entries = read(oracleOut, 'reads.json.gz') as Array<{ request: string }>
    expect(entries.map((entry) => entry.request)).toEqual(['/jsonapi/product-variations/physical/v-1', '/jsonapi/currencies/usd', '/jsonapi/currencies/missing-currency-1'])
  })

  it('asks for a phantom by its resource type, as a module may name one apart from its entity type', async () => {
    const asked: string[][] = []
    const { out } = await build((path, admin) => {
      if (path === '/jsonapi') return { body: { links: { 'store-type': { href: '/jsonapi/store-types' } } } }
      if (path !== `/jsonapi/store-types${LIMIT}`) return undefined
      return { body: { data: [{ type: 'store-type', id: 's-1', attributes: { label: 'Online' } }], links: {}, ...(admin ? { meta: { omitted: { links: { 'item--1': { href: '/jsonapi/store-types/s-2' } } } } } : {}) } }
    }, { phantomData: async (type, uuid) => { asked.push([type, uuid]); return { label: 'Closed' } } })
    expect(asked).toEqual([['store-type', 's-2']])
    expect(read(out, 'resources/en/store-type.json.gz')).toContainEqual({ type: 'store-type', id: 's-2', attributes: { label: 'Closed' } })
  })

  /** A build of one type of configuration, whose lists are given by their path and by who reads them. */
  const roles = (ids: string): unknown[] => [...ids.replaceAll(' ', '')].map((id) => ({ type: 'role--role', id, attributes: { drupal_internal__id: id, dependencies: {} } }))
  const ROLES = '/jsonapi/role/role'
  const buildRoles = async (lists: (path: string, admin: boolean) => Answer | undefined, options: Parameters<typeof build>[1] = {}) => {
    const said: string[] = []
    const { out } = await build((path, admin) => {
      if (path === '/jsonapi') return { body: { links: { 'role--role': { href: ROLES } } } }
      return path.startsWith(`${ROLES}?filter`) ? { body: { data: [] } } : lists(path, admin)
    }, { log: (line) => said.push(line), ...options })
    return { said, out, ids: (read(out, 'resources/en/role--role.json.gz') as Array<{ id: string }>).map(({ id }) => id) }
  }

  it('keeps a type of configuration in the order a visitor gets, which can be another than the administrator\'s', async () => {
    const { ids, said } = await buildRoles((_, admin) => ({ body: { data: roles(admin ? 'abc' : 'cab') } }))
    expect(ids).toEqual([...'cab'])
    expect(said).toContain('  role--role: a visitor gets it in another order than the administrator, and the visitor\'s is kept')
    // The administrator's own order is all there is where a visitor gets none.
    expect((await buildRoles((_, admin) => ({ body: { data: roles(admin ? 'bac' : '') } }))).ids).toEqual([...'bac'])
  })

  it('keeps the order of the first page of a type that refuses an offset, and says that the rest is by name', async () => {
    const names = [...'zyx', ...Array.from({ length: 47 }, (_, index) => `n${String(index).padStart(2, '0')}`)]
    const all = [...names, 'b', 'a'].map((id) => roles('x').map((role) => ({ ...role as object, id, attributes: { drupal_internal__id: id, dependencies: {} } }))[0]!)
    const sorted = [...all].sort((a, b) => (a.id < b.id ? -1 : 1))
    const { ids, said } = await buildRoles((path) => {
      if (path.includes('offset')) return { status: 500, body: { errors: [{ detail: 'array_slice(): Argument #2' }] } }
      if (path.includes('sort=id')) {
        const after = new URLSearchParams(path.split('?')[1]).get('filter[after][condition][value]') ?? ''
        return { body: { data: sorted.filter(({ id }) => id > after).slice(0, 50) } }
      }
      return { body: { data: all.slice(0, 50), links: { next: { href: `${ROLES}?page%5Boffset%5D=50&page%5Blimit%5D=50` } } } }
    })
    expect(ids).toEqual([...names, 'a', 'b'])
    expect(said).toContain('  role--role: the site refuses an offset, so all after its first page is in the order of the names and not in the site\'s')
  })

  const named = (...ids: string[]) => ({ meta: { omitted: { links: { help: { href: 'h' }, ...Object.fromEntries(ids.map((id) => [`item--${id}`, { href: `${ROLES}/${id}` }])) } } } })

  it('has a visitor\'s own copy of what the administrator is refused and the visitor reads', async () => {
    const asked: string[] = []
    const copy = { ...roles('b')[0] as object, links: { self: { href: `${ROLES}/b` } }, relationships: { group_type: { data: { type: 'group--type', id: 'g' } } } }
    const lists = (_: string, admin: boolean): Answer => ({ body: admin ? { data: roles('ad'), ...named('b', 'c') } : { data: [roles('a')[0], copy], ...named('c') } })
    const { out } = await buildRoles(lists, { phantomData: async (_, uuid) => { asked.push(uuid); return { drupal_internal__id: uuid, weight: 1 } } })
    const list = read(out, 'resources/en/role--role.json.gz') as Array<{ id: string }>
    expect(list.find(({ id }) => id === 'b')).toEqual(copy)
    expect(list.find(({ id }) => id === 'c')).toEqual({ type: 'role--role', id: 'c', attributes: { drupal_internal__id: 'c', weight: 1 } })
    // Only what no visitor reads is asked of the site itself.
    expect(asked).toEqual(['c'])
    expect((read(out, 'access/en.json.gz') as Record<string, Access>)['role--role']).toMatchObject({ visible: ['a', 'b'], phantom: ['b', 'c'], omitted: ['c'] })
  })

  it('names one in `visible` for a visitor that reads all that the administrator does too', async () => {
    const { out } = await buildRoles((_, admin) => ({ body: admin ? { data: roles('a'), ...named('b') } : { data: roles('ab') } }))
    expect((read(out, 'access/en.json.gz') as Record<string, Access>)['role--role']).toMatchObject({ visible: ['a', 'b'], phantom: ['b'] })
  })

  /** The attributes that drush gives for one that nobody reads. */
  const phantomData = async (_: string, id: string) => ({ drupal_internal__id: id })
  const page = (offset: number) => `${ROLES}?page%5Boffset%5D=${offset}&page%5Blimit%5D=50`
  /** Many roles, in the order of their names, by their places. */
  const names = Array.from({ length: 120 }, (_, index) => `r${String(index).padStart(3, '0')}`)
  const many = (ids: string[]) => ids.map((id) => ({ type: 'role--role', id, attributes: { drupal_internal__id: id, dependencies: {} } }))
  /** A list as Drupal cuts it: into pages of 50 places first, and then without what the reader is refused, which it names. */
  const cut = (order: string[], refused: Set<string>) => (path: string): Answer => {
    const offset = Number(new URLSearchParams(path.split('?')[1]).get('page[offset]') ?? 0)
    const ids = order.slice(offset, offset + 50)
    return { body: { data: many(ids.filter((id) => !refused.has(id))), ...named(...ids.filter((id) => refused.has(id))), links: order.length > offset + 50 ? { next: { href: page(offset + 50) } } : {} } }
  }

  it('gives what nobody reads the place its name has, so that a page has the same resources as the site\'s', async () => {
    const shut = new Set(names.filter((_, index) => index % 3 === 1))
    const { ids, said } = await buildRoles((path, admin) => cut(names, admin ? shut : new Set([...shut, 'r000']))(path), { phantomData })
    expect(ids).toEqual(names)
    expect(said.filter((line) => line.includes('order'))).toEqual([])
  })

  it('gives what a visitor reads its place in the visitor\'s list, whatever its name', async () => {
    const { ids } = await buildRoles((_, admin) => ({ body: admin ? { data: roles('b c d'), ...named('z', 'a') } : { data: roles('b z c d a') } }), { phantomData })
    expect(ids).toEqual('b z c d a'.split(' '))
    // The administrator's list has more than the visitor's, and the visitor's has more than the administrator's.
    expect((await buildRoles((_, admin) => ({ body: admin ? { data: roles('b c d'), ...named('z', 'a') } : { data: roles('z d a') } }), { phantomData })).ids).toEqual('b c z d a'.split(' '))
  })

  it('keeps one on the page that Drupal named it on where the names are not the order, and says that its place is a guess', async () => {
    const turned = [...names].reverse()
    const shut = new Set(['r100', 'r010'])
    const { ids, said } = await buildRoles((path) => cut(turned, shut)(path), { phantomData })
    expect(ids.slice(0, 50)).toContain('r100')
    expect(ids.slice(100)).toContain('r010')
    expect(ids.filter((id) => !shut.has(id))).toEqual(turned.filter((id) => !shut.has(id)))
    expect(said).toContain('  role--role: 2 that nobody reads have no known place, so where they are in the list is a guess')
  })

  it('puts one without a name at the end of its page', async () => {
    const shut = new Set(['r010'])
    const { ids, said } = await buildRoles((path) => cut(names, shut)(path))
    expect(ids[49]).toBe('r010')
    expect(said).toContain('  role--role: 1 that nobody reads has no known place, so where it is in the list is a guess')
  })

  it('leaves one out that the options exclude, as the visitor\'s copy tells', async () => {
    const { out, ids } = await buildRoles((_, admin) => ({ body: admin ? { data: roles('a'), ...named('b') } : { data: roles('ab') } }), { exclude: ({ attributes }) => attributes?.drupal_internal__id === 'b' })
    expect(ids).toEqual(['a'])
    expect((read(out, 'access/en.json.gz') as Record<string, Access>)['role--role']!.phantom).toEqual([])
  })

  it('records an index link that answers one resource, or none, as a route and not as a type', async () => {
    const answer = { data: null, links: { self: { href: '/jsonapi/current-store' } } }
    const { out } = await build((path, admin) => {
      if (path === '/jsonapi') return { body: { links: { 'current-store': { href: '/jsonapi/current-store' }, currency: { href: '/jsonapi/currencies' } } } }
      if (path.split('?')[0] === '/jsonapi/current-store') return { body: admin ? { ...answer, data: { type: 'store--online', id: 's-1' } } : answer }
      return path === `/jsonapi/currencies${LIMIT}` ? { body: { data: [{ type: 'currency', id: 'usd' }], links: {} } } : undefined
    }, {})
    expect((read(out, 'recorded/routes.json.gz') as Record<string, Recorded>)['GET /jsonapi/current-store']).toMatchObject({ status: 200, body: { data: null } })
    expect(existsSync(join(out, 'resources/en/current-store.json.gz'))).toBe(false)
    expect(read(out, 'resources/en/currency.json.gz')).toHaveLength(1)
  })

  it('leaves an excluded resource out of a route that answers one resource, with what that resource includes', async () => {
    const build_ = user('b', 'build')
    const shop = { type: 'shop--online', id: 's-1', relationships: { uid: { data: { type: 'user--user', id: 'b' } } } }
    const answers: Record<string, unknown> = {
      '/jsonapi/a-shop': { data: shop, included: [build_, user('a', 'a')] },
      '/jsonapi/me': { data: build_, included: [{ type: 'file--file', id: 'f-1' }] },
    }
    const { out } = await build((path) => {
      if (path === '/jsonapi') return { body: { links: { 'a-shop': { href: '/jsonapi/a-shop' }, me: { href: '/jsonapi/me' }, 'user--user': { href: '/jsonapi/user/user' } } } }
      if (path === `/jsonapi/user/user${LIMIT}`) return { body: { data: [user('a', 'a'), build_], links: {} } }
      const answer = answers[path.split('?')[0]!]
      return answer ? { body: answer } : undefined
    }, { exclude: (resource) => (resource.attributes as { name?: string } | undefined)?.name === 'build' })
    const routes = read(out, 'recorded/routes.json.gz') as Record<string, Recorded>
    expect(routes['GET /jsonapi/a-shop']!.body).toEqual({ data: { ...shop, relationships: { uid: { data: null } } }, included: [user('a', 'a')] })
    expect(routes['GET /jsonapi/me']!.body).toEqual({ data: null, included: [] })
  })

  it('stops when a later page of a type answers one resource, rather than keep half the type', async () => {
    await expect(build((path) => {
      if (path === '/jsonapi') return { body: { links: { currency: { href: '/jsonapi/currencies' } } } }
      if (path === `/jsonapi/currencies${LIMIT}`) return { body: { data: [{ type: 'currency', id: 'usd' }], links: { next: { href: '/jsonapi/currencies?page%5Boffset%5D=50' } } } }
      return path === '/jsonapi/currencies?page%5Boffset%5D=50' ? { body: { data: { type: 'currency', id: 'eur' } } } : undefined
    })).rejects.toThrow('answered no list: the snapshot would hold part of /jsonapi/currencies.')
  })

  it('keeps the place of content omitted for every user, whose data nothing gives', async () => {
    const omitted = { omitted: { links: { help: { href: 'h' }, 'item--1': { href: '/jsonapi/block_content/image/b-2' } } } }
    const { out } = await build((path) => {
      if (path === '/jsonapi') return { body: { links: { 'block_content--image': { href: '/jsonapi/block_content/image' } } } }
      return path === `/jsonapi/block_content/image${LIMIT}` ? { body: { data: [{ type: 'block_content--image', id: 'b-1' }], links: {}, meta: omitted } } : undefined
    }, {})
    expect(read(out, 'resources/en/block_content--image.json.gz')).toEqual([{ type: 'block_content--image', id: 'b-1' }, { type: 'block_content--image', id: 'b-2' }])
    expect((read(out, 'access/en.json.gz') as Record<string, unknown>)['block_content--image']).toMatchObject({ phantom: ['b-2'], omitted: ['b-2'] })
  })

  it('says nothing in the manifest of how a preset was made, whose keys are what they were', async () => {
    const { out } = await build(site({ admin: [user('a', 'a')], visitor: [] }), { negotiation: { interface: ['language-url'] } })
    expect(Object.keys(read(out, 'manifest.json') as Manifest)).toEqual(['preset', 'format', 'drupal', 'built', 'origin', 'languages', 'defaultLanguage', 'negotiation', 'files'])
  })

  it('says nothing of what is omitted when it has no token, as it did before `record` learned to', async () => {
    const omitted = { omitted: { links: { help: { href: 'h' }, 'item--1': { href: '/jsonapi/user/user/b' } } } }
    const { out } = await build((path) => {
      if (path === '/jsonapi') return { body: { links: { 'user--user': { href: '/jsonapi/user/user' } } } }
      return path === `/jsonapi/user/user${LIMIT}` ? { body: { data: [user('a', 'a')], links: {}, meta: omitted } } : undefined
    }, { auth: undefined, drupal: { core: '11.5.1', profile: 'x', modules: {} } } as never)
    expect(existsSync(join(out, 'access/en.json.gz'))).toBe(false)
    expect(read(out, 'resources/en/user--user.json.gz')).toHaveLength(1)
    expect((read(out, 'manifest.json') as Manifest).drupal).toEqual({ core: '11.5.1', profile: 'x', modules: {} })
  })

  it('keeps a public file by its own name, as the server decodes the request for it, and writes none outside the dump', async () => {
    const file = (id: string, url: string) => ({ type: 'file--file', id, attributes: { uri: { url: `/sites/default/files/${url}` } } })
    const { out } = await build((path) => {
      if (path === '/jsonapi') return { body: { links: { 'file--file': { href: '/jsonapi/file/file' } } } }
      if (path === `/jsonapi/file/file${LIMIT}`) return { body: { data: [file('f-1', '2022-03/%28Level%29%20Lamp%20%26%20Shade.jpg'), file('f-2', '..%2F..%2Foutside.jpg'), file('f-3', '..%5C..%5Coutside.jpg')], links: {} } }
      return path.startsWith('/sites/default/files/') ? { body: 'image', raw: true } : undefined
    }, {})
    expect(readFileSync(join(out, 'files/2022-03/(Level) Lamp & Shade.jpg'), 'utf8')).toBe('image')
    expect(Object.keys((read(out, 'manifest.json') as Manifest).files).filter((name) => name.startsWith('files/'))).toEqual(['files/2022-03/(Level) Lamp & Shade.jpg'])
  })

  it('records the routes the build names, as a visitor gets them, by their query in its sorted form', async () => {
    const { out } = await build((path, admin) => {
      if (path === '/jsonapi') return { body: { links: {} } }
      if (path === '/jsonapi/carts?include=order_items&fields%5Border--default%5D=state') return { body: { data: [], meta: { admin } } }
      return undefined
    }, { routes: ['/jsonapi/carts?include=order_items&fields%5Border--default%5D=state'] })
    expect((read(out, 'recorded/routes.json.gz') as Record<string, Recorded>)['GET /jsonapi/carts?fields%5Border--default%5D=state&include=order_items']).toMatchObject({ status: 200, body: { data: [], meta: { admin: false } } })
  })

  it('asks the router for the system path of every alias, as a module can hide the id that would name it', async () => {
    const { out } = await build((path) => {
      if (path === '/jsonapi') return { body: { links: { 'path_alias--path_alias': { href: '/jsonapi/path_alias/path_alias' } } } }
      if (path === `/jsonapi/path_alias/path_alias${LIMIT}`) return { body: { data: [{ type: 'path_alias--path_alias', id: 'a-1', attributes: { path: '/product/1', alias: '/products/stool' } }], links: {} } }
      return path === '/router/translate-path?path=%2Fproduct%2F1' ? { body: { resolved: '/products/stool' } } : undefined
    }, {})
    expect((read(out, 'recorded/routes.json.gz') as Record<string, Recorded>)['GET /router/translate-path?path=%2Fproduct%2F1']).toMatchObject({ status: 200, body: { resolved: '/products/stool' } })
  })

  it('keeps the language Drupal answered in on an oracle read, and leaves it off a refusal the engine replays', async () => {
    const oracleOut = mkdtempSync(join(tmpdir(), 'oracle-'))
    const { out } = await build(site({ admin: [], visitor: [] }, (path) => (path === '/jsonapi/node/secret' ? { status: 403, headers: { 'content-language': 'en' }, body: {} } : path === '/es/jsonapi' ? { headers: { 'content-language': 'es' }, body: {} } : undefined)), { oracleOut, oracle: ['/es/jsonapi', '/jsonapi/node/secret'] })
    const entries = read(oracleOut, 'reads.json.gz') as Array<{ request: string, headers: Record<string, string> }>
    expect(entries.find((entry) => entry.request === '/es/jsonapi')!.headers['content-language']).toBe('es')
    const routes = read(out, 'recorded/routes.json.gz') as Record<string, { headers: Record<string, string> }>
    expect(routes['GET /jsonapi/node/secret']!.headers).toEqual({ 'content-type': 'application/vnd.api+json' })
  })

  it('records the site\'s cache headers, keeps them on an oracle read, and on a route only where it sends its own', async () => {
    const shared = { 'cache-control': 'max-age=300, public', vary: 'Cookie, X-Consumer-ID', expires: 'Sun, 19 Nov 1978 05:00:00 GMT' }
    const kept = { 'cache-control': 'must-revalidate, no-cache, private', vary: 'X-Consumer-ID', expires: 'Sun, 19 Nov 1978 05:00:00 GMT' }
    const stock = site({ admin: [], visitor: [] })
    const oracleOut = mkdtempSync(join(tmpdir(), 'oracle-'))
    const { manifest, out } = await build((path, admin) => {
      if (path === '/jsonapi') return { ...stock(path, admin)!, headers: shared }
      if (path === '/session/token') return { headers: { 'content-type': 'text/plain', ...kept }, body: 't', raw: true }
      if (path === '/jsonapi/node/secret' || path === '/jsonapi/node/secret?filter=1') return { status: 403, headers: { ...shared, vary: 'Cookie, X-Consumer-ID, Authorization' }, body: {} }
      return stock(path, admin)
    }, { oracleOut, oracle: ['/jsonapi/node/secret?filter=1'] })
    expect(manifest.cache).toEqual({ public: shared, private: kept })
    const entries = read(oracleOut, 'reads.json.gz') as Array<{ request: string, headers: Record<string, string> }>
    expect(entries[0]!.headers).toMatchObject({ ...shared, vary: 'Cookie, X-Consumer-ID, Authorization' })
    const routes = read(out, 'recorded/routes.json.gz') as Record<string, { headers: Record<string, string> }>
    expect(routes['GET /jsonapi/node/secret']!.headers).toEqual({ 'content-type': 'application/vnd.api+json', vary: 'Cookie, X-Consumer-ID, Authorization' })
  })

  it('records a refusal answered apart from the site against the pair the engine replays it with', async () => {
    const shared = { 'cache-control': 'max-age=300, public', vary: 'Cookie, X-Consumer-ID', expires: 'Sun, 19 Nov 1978 05:00:00 GMT' }
    const kept = { 'cache-control': 'must-revalidate, no-cache, private', vary: 'X-Consumer-ID', expires: 'Sun, 19 Nov 1978 05:00:00 GMT' }
    const stock = site({ admin: [], visitor: [] })
    const oracleOut = mkdtempSync(join(tmpdir(), 'oracle-'))
    const { out } = await build((path, admin) => {
      if (path === '/jsonapi') return { ...stock(path, admin)!, headers: shared }
      if (path === '/session/token') return { headers: { 'content-type': 'text/plain', ...kept }, body: 't', raw: true }
      // A route of its own that sends no Vary or Expires, asked with no query.
      if (path === '/jsonapi/node/locked') return { status: 403, headers: { 'cache-control': 'no-store, private' }, body: {} }
      // One that sends the site's private pair exactly, which the replay would take for a public answer without it.
      if (path === '/jsonapi/node/closed') return { status: 403, headers: kept, body: {} }
      return stock(path, admin)
    }, { oracleOut, oracle: ['/jsonapi/node/locked', '/jsonapi/node/closed'] })
    const routes = read(out, 'recorded/routes.json.gz') as Record<string, { headers: Record<string, string> }>
    expect(routes['GET /jsonapi/node/locked']!.headers).toEqual({ 'content-type': 'application/vnd.api+json', 'cache-control': 'no-store, private', vary: '', expires: '' })
    expect(routes['GET /jsonapi/node/closed']!.headers).toEqual({ 'content-type': 'application/vnd.api+json', 'cache-control': kept['cache-control'] })
  })

  it('records a Vary a site without Consumers leaves off its private answers as nothing to keep', async () => {
    const shared = { 'cache-control': 'max-age=300, public', vary: 'Cookie' }
    const kept = { 'cache-control': 'must-revalidate, no-cache, private' }
    const stock = site({ admin: [], visitor: [] })
    const oracleOut = mkdtempSync(join(tmpdir(), 'oracle-'))
    const { out } = await build((path, admin) => {
      if (path === '/jsonapi') return { ...stock(path, admin)!, headers: shared }
      if (path === '/session/token') return { headers: { 'content-type': 'text/plain', ...kept }, body: 't', raw: true }
      if (path === '/jsonapi/node/closed') return { status: 403, headers: kept, body: {} }
      return stock(path, admin)
    }, { oracleOut, oracle: ['/jsonapi/node/closed'] })
    const routes = read(out, 'recorded/routes.json.gz') as Record<string, { headers: Record<string, string> }>
    expect(routes['GET /jsonapi/node/closed']!.headers).toEqual({ 'content-type': 'application/vnd.api+json', 'cache-control': kept['cache-control'] })
  })

  it('records no cache headers from a site that sends no Cache-Control', async () => {
    const oracleOut = mkdtempSync(join(tmpdir(), 'oracle-'))
    const { manifest, out } = await build(site({ admin: [], visitor: [] }, (path) => (path.startsWith('/jsonapi/node/secret') ? { status: 403, headers: { vary: 'Authorization' }, body: {} } : undefined)), { oracleOut, oracle: ['/jsonapi/node/secret?filter=1'] })
    expect(manifest.cache).toBeUndefined()
    const routes = read(out, 'recorded/routes.json.gz') as Record<string, { headers: Record<string, string> }>
    expect(routes['GET /jsonapi/node/secret']!.headers).toEqual({ 'content-type': 'application/vnd.api+json' })
  })

  it('leaves no manifest when a rebuild stops, so the directory reads as no finished build', async () => {
    const { out } = await build(site({ admin: [], visitor: [] }))
    expect(existsSync(join(out, 'manifest.json'))).toBe(true)
    await expect(build(() => ({ status: 500, body: {} }), {}, out)).rejects.toThrow()
    expect(existsSync(join(out, 'manifest.json'))).toBe(false)
  })

  it('clears what a stopped rebuild wrote, however many builds stop, so the next one loads', async () => {
    const stock = site({ admin: [user('a', 'a')], visitor: [user('a', 'a')] }, (path) => (path === '/broken' ? { headers: { 'content-type': 'application/json' }, body: '{', raw: true } : undefined))
    const { out } = await build(stock)
    const stopped = { oracleOut: mkdtempSync(join(tmpdir(), 'oracle-')), oracle: ['/broken'] }
    await expect(build(stock, stopped, out)).rejects.toThrow()
    expect(existsSync(join(out, 'resources/en/user--user.json.gz'))).toBe(true)
    await expect(build(() => ({ status: 500, body: {} }), {}, out)).rejects.toThrow()
    await build(stock, { skipTypes: ['user--user'] }, out)
    expect(existsSync(join(out, 'resources/en/user--user.json.gz'))).toBe(false)
    expect(() => loadDump(out)).not.toThrow()
  })

  it('names the dump\'s format in its manifest', async () => {
    const { manifest } = await build(site({ admin: [], visitor: [] }))
    expect(manifest.format).toBe(1)
  })

  it('keeps a boundary on the origin in what it writes', async () => {
    const out = mkdtempSync(join(tmpdir(), 'crawl-'))
    let own = ''
    const { server, base } = await drupal((path) => (path === '/jsonapi' ? { body: { links: {}, note: `${own}.evil/a ${own}:9/b ${own}/c` } } : undefined))
    servers.push(server)
    own = base
    await crawl({ baseUrl: base, out, preset: 't', languages: { en: '' }, defaultLanguage: 'en', drupal: { core: '11', profile: 'x', modules: {} }, log: () => undefined })
    expect((read(out, 'index/en.json') as { note: string }).note).toBe(`${base}.evil/a ${base}:9/b https://drupal.invalid/c`)
  })

  it('records a refusal by its path only when the plain path is refused too', async () => {
    const { out } = await build(site({ admin: [user('a', 'a')], visitor: [user('a', 'a')] }, (path) => {
      if (path === '/jsonapi/user/user?filter=1') return { status: 403, body: {} }
      if (path === '/jsonapi/user/user') return { body: { data: [] } }
      return undefined
    }), { oracle: ['/jsonapi/user/user?filter=1'] })
    expect(read(out, 'recorded/routes.json.gz')).not.toHaveProperty(['GET /jsonapi/user/user'])
  })

  it('records a term\'s system path, and leaves nothing of an earlier build behind', async () => {
    const out = mkdtempSync(join(tmpdir(), 'crawl-'))
    mkdirSync(join(out, 'oracle'), { recursive: true })
    writeFileSync(join(out, 'oracle/queries.json.gz'), 'old')
    writeFileSync(join(out, 'manifest.json'), JSON.stringify({ files: { 'oracle/queries.json.gz': 'x' } }))
    await build((path) => {
      if (path === '/jsonapi') return { body: { links: { 'taxonomy_term--t': { href: '/jsonapi/taxonomy_term/t' } } } }
      if (path === `/jsonapi/taxonomy_term/t${LIMIT}`) return { body: { data: [{ type: 'taxonomy_term--t', id: 't', attributes: { drupal_internal__tid: 7 } }], links: {} } }
      return undefined
    }, {}, out)
    expect(existsSync(join(out, 'oracle/queries.json.gz'))).toBe(false)
    expect(read(out, 'recorded/routes.json.gz')).toHaveProperty(['GET /router/translate-path?path=%2Ftaxonomy%2Fterm%2F7'])
  })

  it('records the router under each prefixed language too, asked for the path with its prefix and without', async () => {
    const node = (langcode: string, alias: string) => ({ type: 'node--page', id: 'n', attributes: { langcode, drupal_internal__nid: 5, path: { alias } } })
    const { out } = await build((path) => {
      if (path === '/jsonapi' || path === '/es/jsonapi') return { body: { links: { 'node--page': { href: `${path}/node/page` } } } }
      if (path === `/jsonapi/node/page${LIMIT}`) return { body: { data: [node('en', '/about')], links: {} } }
      if (path === `/es/jsonapi/node/page${LIMIT}`) return { body: { data: [node('es', '/recetas')], links: {} } }
      return undefined
    }, { languages: { en: '', es: 'es' } })
    const routes = read(out, 'recorded/routes.json.gz') as Record<string, unknown>
    for (const path of ['/es/recetas', '/recetas', '/es', '/', '/es/node/5', '/node/5']) expect(routes).toHaveProperty([`GET /es/router/translate-path?path=${encodeURIComponent(path)}`])
    expect(routes).toHaveProperty([`GET /router/translate-path?path=${encodeURIComponent('/es/recetas')}`])
    // The default language has no prefix here, so its router is the unprefixed one alone.
    expect(Object.keys(routes).filter((key) => key.startsWith('GET /en/router'))).toEqual([])
  })

  it('records a type that refuses page[offset], in each language, and nothing for a type that takes one', async () => {
    const refusal: Answer = { status: 500, body: { errors: [{ status: '500', detail: 'array_slice(): Argument #2 ($offset) must be of type int, string given' }] } }
    const { out } = await build((path) => {
      if (path === '/jsonapi' || path === '/es/jsonapi') return { body: { links: { 'menu--menu': { href: `${path}/menu/menu` }, 'node--page': { href: `${path}/node/page` } } } }
      if (path.endsWith(`/menu/menu${LIMIT}`)) return { body: { data: [{ type: 'menu--menu', id: 'm', attributes: { drupal_internal__id: 'main' } }], links: {} } }
      if (path.endsWith(`/node/page${LIMIT}`)) return { body: { data: [], links: {} } }
      if (path.endsWith('/menu/menu?page%5Boffset%5D=0')) return refusal
      if (path.endsWith('/node/page?page%5Boffset%5D=0')) return { body: { data: [] } }
      return undefined
    }, { languages: { en: '', es: 'es' } })
    const routes = read(out, 'recorded/routes.json.gz') as Record<string, { status: number }>
    expect(routes['GET /jsonapi/menu/menu?page%5Boffset%5D=0']).toMatchObject({ status: 500 })
    expect(routes['GET /es/jsonapi/menu/menu?page%5Boffset%5D=0']).toMatchObject({ status: 500 })
    expect(routes).not.toHaveProperty(['GET /jsonapi/node/page?page%5Boffset%5D=0'])
  })

  it('tries a failed page[offset] probe again, and records nothing when the type answers the next time', async () => {
    let tries = 0
    const { out } = await build((path) => {
      if (path === '/jsonapi') return { body: { links: { 'menu--menu': { href: '/jsonapi/menu/menu' } } } }
      if (path.endsWith(`/menu/menu${LIMIT}`)) return { body: { data: [{ type: 'menu--menu', id: 'm', attributes: { drupal_internal__id: 'main' } }], links: {} } }
      if (path.endsWith('/menu/menu?page%5Boffset%5D=0')) return ++tries < 3 ? { status: 503, body: { errors: [{ status: '503' }] } } : { body: { data: [] } }
      return undefined
    })
    expect(tries).toBe(3)
    expect(read(out, 'recorded/routes.json.gz')).not.toHaveProperty(['GET /jsonapi/menu/menu?page%5Boffset%5D=0'])
  })

  it('records no page[offset] failure that is not a JSON:API error, and says so', async () => {
    const lines: string[] = []
    const { out } = await build((path) => {
      if (path === '/jsonapi') return { body: { links: { 'menu--menu': { href: '/jsonapi/menu/menu' } } } }
      if (path.endsWith(`/menu/menu${LIMIT}`)) return { body: { data: [{ type: 'menu--menu', id: 'm', attributes: { drupal_internal__id: 'main' } }], links: {} } }
      if (path.endsWith('/menu/menu?page%5Boffset%5D=0')) return { status: 503, headers: { 'content-type': 'text/html' }, body: '<h1>Service Unavailable</h1>', raw: true }
      return undefined
    }, { log: (line) => lines.push(line) })
    expect(read(out, 'recorded/routes.json.gz')).not.toHaveProperty(['GET /jsonapi/menu/menu?page%5Boffset%5D=0'])
    expect(lines).toContain('  menu--menu: page[offset] answered 503 without a JSON:API error, so nothing is recorded')
  })

  it('records a type a visitor may not filter on a build without a token too, from the visitor\'s own read', async () => {
    const { server, base } = await drupal((path) => {
      if (path === '/jsonapi') return { body: { links: { 'canvas_page--canvas_page': { href: '/jsonapi/canvas_page/canvas_page' } } } }
      if (path === `/jsonapi/canvas_page/canvas_page${LIMIT}`) return { body: { data: [{ type: 'canvas_page--canvas_page', id: 'p' }], links: {} } }
      if (path.startsWith('/jsonapi/canvas_page/canvas_page?filter')) return { body: { data: [], links: {} } }
      return undefined
    })
    servers.push(server)
    const out = mkdtempSync(join(tmpdir(), 'crawl-'))
    await crawl({ baseUrl: base, out, preset: 't', languages: { en: '' }, defaultLanguage: 'en', drupal: { core: '11', profile: 'x', modules: {} }, log: () => undefined })
    expect((read(out, 'access/en.json.gz') as Record<string, { unfilterable?: true }>)['canvas_page--canvas_page']).toEqual({ unfilterable: true })
  })
})

describe('what each account may read', () => {
  const BARE = 'The current user is not allowed to GET the selected resource.'
  const refusal = (reason = ''): Answer => ({ status: 403, body: { errors: [{ status: '403', detail: `${BARE}${reason}` }] } })
  const post = (id: string, attributes: Record<string, unknown> = {}) => ({ type: 'post--post', id, attributes: { title: id, ...attributes } })
  const member = user('u-ann', 'ann')
  const posts = [post('open', { note: 'n' }), post('own', { note: 'n' }), post('group', { note: 'n' }), post('draft', { note: 'n' })]
  /** A visitor reads one post, `ann` reads three of the four, one of them without its note, and the administrator them all. */
  const community = (signedOut: string[] = []) => (path: string, admin: boolean, headers: Record<string, string | string[] | undefined> = {}): Answer | undefined => {
    const ann = headers.cookie === 'SESSann=1'
    const [pathname, search = ''] = path.split('?') as [string, string?]
    if (pathname === '/user/login') return { body: { logout_token: 'out' }, headers: { 'set-cookie': 'SESSann=1; path=/; HttpOnly' } }
    if (pathname === '/user/logout') { signedOut.push(path); return { status: 204, body: '' } }
    if (pathname === '/jsonapi') return { body: { links: { 'post--post': { href: '/jsonapi/post/post' }, 'user--user': { href: '/jsonapi/user/user' }, 'secret--secret': { href: '/jsonapi/secret/secret' } } } }
    if (pathname === '/jsonapi/user/user') return { body: { data: [member], links: {} } }
    if (pathname === '/jsonapi/secret/secret') return admin ? { body: { data: [{ type: 'secret--secret', id: 's', attributes: { dependencies: {} } }], links: {} } } : { status: 403, body: {} }
    if (pathname === '/jsonapi/post/post') {
      if (search.includes('note')) return ann || admin ? { body: { data: [] } } : refusal()
      if (search.includes('title')) return ann || !admin ? refusal() : { body: { data: [] } }
      if (admin) return { body: { data: posts, links: {} } }
      if (!ann) return { body: { data: [post('open')], links: {} } }
      const data = [posts[0], posts[1], post('group')]
      return { body: { data, links: {}, meta: { omitted: { links: { help: { href: 'x' }, 'item--1': { href: '/jsonapi/post/post/draft' } } } } } }
    }
    if (pathname === '/jsonapi/post/post/draft') return ann ? refusal(' It is a draft.') : refusal()
    if (pathname.startsWith('/jsonapi/post/post/')) return refusal(' Sign in to read it.')
    if (pathname === '/router/translate-path') return ann ? { body: { resolved: `/user/logout?token=${'t0k-'.repeat(11).slice(0, 43)}` } } : refusal()
    if (pathname === '/jsonapi/decoupled/settings') return { body: { site: 'the same' } }
    return undefined
  }
  const identities = { accounts: [{ name: 'ann', password: 'ann' }, { name: 'nobody', password: 'x' }], consumers: [] }
  const accountAccess = ['ann']

  it('is read with its own session, against what the administrator read', async () => {
    const signedOut: string[] = []
    const { out } = await build(community(signedOut), { identities, accountAccess })
    const accounts = read(out, 'accounts.json.gz') as NonNullable<Dump['accounts']>
    expect(Object.keys(accounts)).toEqual(['u-ann'])
    expect(accounts['u-ann']!.en).toEqual({
      'post--post': {
        visible: ['open', 'own', 'group'],
        withheld: { group: ['note'] },
        omitted: ['draft'],
        // One reason for every resource it refuses, so none is named.
        refusals: { [`${BARE} It is a draft.`]: [] },
        // A visitor may filter by neither the title nor the note, and this account by the note alone.
        unsortable: ['title'],
      },
      'secret--secret': { forbidden: true },
    })
    // Every session it opened is closed.
    expect(signedOut).toEqual(['/user/logout?_format=json&token=out'])
  })

  it('names the resources Drupal gives a reason for, when it does not give every one the same', async () => {
    const { out } = await build(community(), { identities, accountAccess })
    const visitor = (read(out, 'access/en.json.gz') as Record<string, Access>)['post--post']!
    expect(visitor.refusals).toEqual({ [`${BARE} Sign in to read it.`]: ['own', 'group'] })
  })

  it('keeps a route\'s answer to an account where it is not the visitor\'s', async () => {
    const { out } = await build(community(), { identities, accountAccess })
    const routes = read(out, 'recorded/routes.json.gz') as Record<string, Recorded>
    const front = 'GET /router/translate-path?path=%2F'
    expect(routes[front]!.status).toBe(403)
    expect(routes[`${front}#u-ann`]).toMatchObject({ status: 200, body: { resolved: '/user/logout?token=token' } })
    expect(routes['GET /jsonapi/decoupled/settings']).toBeDefined()
    expect(routes['GET /jsonapi/decoupled/settings#u-ann']).toBeUndefined()
  })

  /** The community, with some of its answers to a session replaced. */
  const but = (replace: (path: string) => Answer | undefined, signedOut: string[] = []) => (path: string, admin: boolean, headers: Record<string, string | string[] | undefined> = {}): Answer | undefined =>
    (headers.cookie || path.startsWith('/user/login') ? replace(path) : undefined) ?? community(signedOut)(path, admin, headers)

  it('keeps a view an account may open and a visitor may not', async () => {
    const view = { type: 'view--view', id: 'v', attributes: { drupal_internal__id: 'members', display: { default: {}, staff: {} } } }
    const { out } = await build((path, admin, headers = {}) => {
      if (path === '/jsonapi') return { body: { links: { 'user--user': { href: '/jsonapi/user/user' }, 'view--view': { href: '/jsonapi/view/view' } } } }
      if (path.startsWith('/jsonapi/view/view')) return { body: { data: [view], links: {} } }
      if (path === '/jsonapi/views/members/default') return headers.cookie ? { body: { data: [member] } } : refusal()
      if (path === '/jsonapi/views/members/staff') return refusal()
      return community()(path, admin, headers)
    }, { identities, accountAccess })
    const views = Object.keys(read(out, 'recorded/routes.json.gz') as Record<string, Recorded>).filter((key) => key.includes('/views/'))
    expect(views).toEqual(['GET /jsonapi/views/members/default#u-ann'])
  })

  it('gives an account\'s own copy of what the administrator is refused, where a visitor gets none', async () => {
    const lines: string[] = []
    const omits = (...ids: string[]) => ({ omitted: { links: Object.fromEntries(ids.map((id) => [`item--${id}`, { href: `/jsonapi/post/post/${id}` }])) } })
    const signedOut: string[] = []
    const { out } = await build((path, admin, headers = {}) => {
      if (path !== `/jsonapi/post/post${LIMIT}`) return community(signedOut)(path, admin, headers)
      if (admin) return { body: { data: [post('open')], meta: omits('mine', 'both') } }
      // The visitor reads one of them without its note, and `ann` reads the other one alone.
      return { body: headers.cookie ? { data: [post('open'), post('mine', { note: 'm' })], meta: omits('both') } : { data: [post('open'), post('both', { extra: 1 })], meta: omits('mine') } }
    }, { identities, accountAccess, log: (line) => lines.push(line) })
    const list = read(out, 'resources/en/post--post.json.gz') as Array<{ id: string }>
    expect(list.find(({ id }) => id === 'mine')).toEqual(post('mine', { note: 'm' }))
    expect(list.find(({ id }) => id === 'both')).toEqual(post('both', { extra: 1 }))
    expect((read(out, 'accounts.json.gz') as NonNullable<Dump['accounts']>)['u-ann']!.en!['post--post']).toMatchObject({ visible: ['open', 'mine'], omitted: ['both'] })
    expect(lines).toContain('  post--post: 1 that a visitor and the administrator are refused, as an account reads it')
  })

  it('gives what only an account reads its place in the list of that account', async () => {
    const { out } = await build((path, admin, headers = {}) => {
      if (path !== `/jsonapi/post/post${LIMIT}`) return community()(path, admin, headers)
      const seen = [post('open'), post('last')]
      if (admin) return { body: { data: seen, meta: { omitted: { links: { 'item--1': { href: '/jsonapi/post/post/mine' }, 'item--2': { href: '/jsonapi/post/post/shut' } } } } } }
      return { body: { data: headers.cookie ? [seen[0], post('mine'), seen[1]] : seen } }
    }, { identities, accountAccess })
    expect((read(out, 'resources/en/post--post.json.gz') as Array<{ id: string }>).map(({ id }) => id)).toEqual(['open', 'mine', 'last', 'shut'])
  })

  it('withholds a field from an account that the visitor\'s copy has and the account\'s does not', async () => {
    const { out } = await build((path, admin, headers = {}) => {
      if (path !== `/jsonapi/post/post${LIMIT}`) return community()(path, admin, headers)
      if (admin) return { body: { data: [post('open')], meta: { omitted: { links: { 'item--1': { href: '/jsonapi/post/post/both' } } } } } }
      return { body: { data: [post('open'), post('both', headers.cookie ? {} : { extra: 1 })] } }
    }, { identities, accountAccess })
    expect((read(out, 'accounts.json.gz') as NonNullable<Dump['accounts']>)['u-ann']!.en!['post--post']).toMatchObject({ visible: ['open', 'both'], withheld: { both: ['extra'] } })
  })

  it('is not recorded where the build does not ask for it, whatever passwords there are', async () => {
    const signedOut: string[] = []
    const { out } = await build(community(signedOut), { identities })
    expect(existsSync(join(out, 'accounts.json.gz'))).toBe(false)
    expect(signedOut).toEqual([])
  })

  it('stops the build before the crawl for an account with no password, and at one the site does not have', async () => {
    const nothing = () => { throw new Error('asked') }
    await expect(build(nothing, { identities: { accounts: [{ name: 'ann' }], consumers: [] }, accountAccess })).rejects.toThrow('accountAccess names ann, which has no password in identities.')
    await expect(build(nothing, { accountAccess })).rejects.toThrow('accountAccess names ann, which has no password in identities.')
    await expect(build(community(), { identities, accountAccess: ['nobody'] })).rejects.toThrow('accountAccess names nobody, which is no user in the snapshot.')
  })

  it('stops the build when an account cannot sign in, or could not be signed out after', async () => {
    const login = (answer: Answer) => build(but((path) => (path.startsWith('/user/login') ? answer : undefined)), { identities, accountAccess })
    await expect(login({ status: 400, body: { message: 'Sorry, unrecognized username or password.' } })).rejects.toThrow('ann could not sign in: /user/login answered 400.')
    await expect(login({ body: { logout_token: 'out' } })).rejects.toThrow('ann could not sign in: /user/login answered 200.')
    await expect(login({ body: {}, headers: { 'set-cookie': 'SESSann=1; path=/' } })).rejects.toThrow('/user/login gave ann no logout_token to sign out with, so its session stays open on the site.')
    await expect(login({ body: '<html>', raw: true, headers: { 'set-cookie': 'SESSann=1; path=/' } })).rejects.toThrow('/user/login gave ann no logout_token')
  })

  it('is not taken from a session that has ended, which reads as a refusal of every type', async () => {
    const ended = (at: string) => build(but((path) => (path.startsWith(at) ? { status: 401, body: {} } : undefined)), { identities, accountAccess })
    await expect(ended('/jsonapi/post/post')).rejects.toThrow('GET /jsonapi/post/post answered 401 to a signed-in account')
    await expect(ended('/jsonapi/decoupled/settings')).rejects.toThrow('GET /jsonapi/decoupled/settings answered 401 to ann')
  })

  it('stops the build when Drupal refuses to sign an account out, or does not answer', async () => {
    await expect(build(but((path) => (path.startsWith('/user/logout') ? { status: 403, body: {} } : undefined)), { identities, accountAccess })).rejects.toThrow('/user/logout answered 403 to ann: the session would stay open.')
    // A header no client takes breaks the answer off, as a server that goes away does.
    await expect(build(but((path) => (path.startsWith('/user/logout') ? { body: '', raw: true, headers: { 'content-length': '-1' } } : undefined)), { identities, accountAccess })).rejects.toThrow('/user/logout failed for ann: ')
  })

  it('signs out every account the oracle asked as, when a read of it fails too', async () => {
    const oracleOut = mkdtempSync(join(tmpdir(), 'oracle-'))
    const signedOut: string[] = []
    const both = { accounts: [{ name: 'ann', password: 'ann' }, { name: 'bob', password: 'bob' }], consumers: [] }
    const broken = but((path) => (path === '/broken' ? { body: '{', raw: true } : undefined), signedOut)
    await expect(build(broken, { identities: both, accountAccess, oracleOut, oracle: ['@ann /jsonapi', '@bob /jsonapi', '@ann /broken'] })).rejects.toThrow()
    // Once for what `ann` may read, and once for each account of the oracle.
    expect(signedOut).toHaveLength(3)
    // A session that could not be closed is named beside the failure that stopped the build.
    const lines: string[] = []
    let sessions = 0
    const stuck = but((path) => (path === '/broken' ? { body: '{', raw: true } : path.startsWith('/user/logout') && ++sessions > 1 ? { status: 403, body: {} } : undefined))
    await expect(build(stuck, { identities, accountAccess, oracleOut, oracle: ['@ann /broken'], log: (line) => lines.push(line) })).rejects.toThrow('JSON')
    expect(lines).toContain('/user/logout answered 403 to ann: the session would stay open.')
  })

  it('is held to a refusal of a type that has nothing in it', async () => {
    const empty = but((path) => (path.startsWith('/jsonapi/draft/draft') ? refusal() : undefined))
    const { out } = await build((path, admin, headers) => {
      if (path === '/jsonapi') return { body: { links: { 'user--user': { href: '/jsonapi/user/user' }, 'draft--draft': { href: '/jsonapi/draft/draft' } } } }
      return empty(path, admin, headers) ?? (path.startsWith('/jsonapi/draft/draft') ? { body: { data: [], links: {} } } : undefined)
    }, { identities, accountAccess })
    expect(existsSync(join(out, 'resources/en/draft--draft.json.gz'))).toBe(false)
    expect((read(out, 'accounts.json.gz') as NonNullable<Dump['accounts']>)['u-ann']!.en).toEqual({ 'draft--draft': { forbidden: true } })
  })

  it('asks why of one resource of a configuration type, and of the default language\'s fields alone', async () => {
    const asked: string[] = []
    const config = ['a', 'b', 'c'].map((id) => ({ type: 'post--post', id, attributes: { dependencies: {}, title: id } }))
    const { out } = await build((path, admin, headers = {}) => {
      if (headers.cookie) asked.push(path)
      const plain = path.replace(/^\/es/, '')
      if (plain === '/jsonapi') return { body: { links: Object.fromEntries(['post--post', 'user--user'].map((type) => [type, { href: `${path.startsWith('/es') ? '/es' : ''}/jsonapi/${type.replace('--', '/')}` }])) } }
      if (plain.startsWith('/jsonapi/post/post?') && !plain.includes('filter')) return { body: { data: admin ? config : config.slice(0, 1), links: {} } }
      return community()(plain, admin, headers)
    }, { identities, accountAccess, languages: { en: '', es: 'es' } })
    const accounts = read(out, 'accounts.json.gz') as NonNullable<Dump['accounts']>
    expect(asked.filter((path) => /\/post\/post\/\w+$/.test(path))).toEqual(['/jsonapi/post/post/b', '/es/jsonapi/post/post/b'])
    expect(accounts['u-ann']!.en!['post--post']!.unsortable).toEqual(['title'])
    expect(accounts['u-ann']!.es!['post--post']).toEqual({ visible: ['a'], refusals: { [`${BARE} Sign in to read it.`]: [] } })
  })

  it('stops a build that reads as a visitor, which has nothing to hold it against', async () => {
    await expect(build(community(), { identities, accountAccess, auth: undefined as never })).rejects.toThrow('accountAccess names ann, and a recording without `access`')
  })

  it('is held to by the oracle, which asks as an account when a line names one', async () => {
    const oracleOut = mkdtempSync(join(tmpdir(), 'oracle-'))
    const { out } = await build(community(), { identities, accountAccess, oracleOut, oracle: ['/jsonapi/post/post/{post--post:1}', '@ann /jsonapi/post/post'] })
    const entries = read(oracleOut, 'reads.json.gz') as Array<{ request: string, as?: string, body: { data: unknown[] } }>
    expect(entries.map(({ request, as }) => [as, request])).toEqual([[undefined, '/jsonapi/post/post/own'], ['ann', '/jsonapi/post/post']])
    expect(entries[1]!.body.data).toHaveLength(3)
    // Only a visitor's refusal is kept as the path's.
    expect((read(out, 'recorded/routes.json.gz') as Record<string, Recorded>)['GET /jsonapi/post/post/own']!.status).toBe(403)
    await expect(build(community(), { identities, accountAccess, oracleOut, oracle: ['@bob /jsonapi'] })).rejects.toThrow('The requests file asks as bob, which has no password in identities.')
  })
})

describe('a site that gets in the way', () => {
  it('stops on an index that is not JSON:API, rather than building nothing', async () => {
    await expect(build((path) => (path === '/jsonapi' ? { body: '<html>Install</html>' } : undefined))).rejects.toThrow('not a JSON:API index')
  })

  it('reads a type by id when the site cannot take an offset, past a page that exposes no machine name', async () => {
    const view = (id: string) => ({ type: 'view--view', id, attributes: { label: id } })
    const refused = { status: 500, body: { errors: [{ detail: 'array_slice(): Argument #2 ($offset) must be of type int, string given' }] } }
    const routes = (path: string) => {
      if (path === '/jsonapi') return { body: { links: { self: { href: 'x' }, 'view--view': { href: 'http://x.test/jsonapi/view/view' } } } }
      if (path === `/jsonapi/view/view${LIMIT}`) return { body: { data: [view('a'), view('b')], links: { next: { href: 'http://x.test/jsonapi/view/view?page%5Boffset%5D=2&page%5Blimit%5D=50' } } } }
      if (path.includes('page%5Boffset%5D')) return refused
      if (path.startsWith('/jsonapi/view/view?sort=id')) {
        if (!path.includes('filter')) return { body: { data: [view('a'), view('b')], links: {} } }
        return { body: { data: path.endsWith('%5D=b') ? [view('c')] : [], links: {} } }
      }
      return undefined
    }
    const { out } = await build(routes)
    expect((read(out, 'resources/en/view--view.json.gz') as Array<{ id: string }>).map((resource) => resource.id)).toEqual(['a', 'b', 'c'])
  })

  it('keeps a type it read by id in the order Drupal lists it, by machine name', async () => {
    const component = (id: string, name: string) => ({ type: 'component--component', id, attributes: { drupal_internal__id: name } })
    const routes = (path: string) => {
      if (path === '/jsonapi') return { body: { links: { 'component--component': { href: '/jsonapi/component/component' } } } }
      if (path === `/jsonapi/component/component${LIMIT}`) return { body: { data: [component('2', 'block.a')], links: { next: { href: '/jsonapi/component/component?page%5Boffset%5D=1&page%5Blimit%5D=50' } } } }
      if (path.includes('page%5Boffset%5D')) return { status: 500, body: { errors: [{ detail: 'array_slice(): Argument #2 ($offset) must be of type int, string given' }] } }
      if (path.startsWith('/jsonapi/component/component?sort=id')) return { body: { data: path.includes('filter') ? [] : [component('1', 'sdc.z'), component('2', 'block.a'), component('3', 'js.m')], links: {} } }
      return undefined
    }
    const { out } = await build(routes)
    expect((read(out, 'resources/en/component--component.json.gz') as Array<{ attributes: { drupal_internal__id: string } }>).map((resource) => resource.attributes.drupal_internal__id)).toEqual(['block.a', 'js.m', 'sdc.z'])
  })

  /** A type of three resources over two pages, whose first page is in another order for the first `unsettled` reads. */
  const unsettledSite = (unsettled: number) => {
    const display = (id: string) => ({ type: 'display--display', id, attributes: { label: id } })
    let reads = 0
    return (path: string): Answer | undefined => {
      if (path === '/jsonapi') return { body: { links: { 'display--display': { href: '/jsonapi/display/display' } } } }
      if (path === `/jsonapi/display/display${LIMIT}`) return { body: { data: reads++ < unsettled ? [display('c'), display('a')] : [display('a'), display('b')], links: { next: { href: '/jsonapi/display/display?page%5Boffset%5D=2&page%5Blimit%5D=50' } } } }
      if (path.includes('page%5Boffset%5D=2')) return { body: { data: [display('c')], links: {} } }
      return undefined
    }
  }

  it('reads a type again when its pages repeat a resource, as they then miss another', async () => {
    const lines: string[] = []
    const { out } = await build(unsettledSite(1), { log: (line) => lines.push(line) })
    expect((read(out, 'resources/en/display--display.json.gz') as Array<{ id: string }>).map((resource) => resource.id)).toEqual(['a', 'b', 'c'])
    expect(lines).toContain('  /jsonapi/display/display: its pages repeat 1 of 3 resources, so it is read again')
  })

  it('stops when a type\'s pages go on repeating a resource, rather than leave another out', async () => {
    await expect(build(unsettledSite(Infinity))).rejects.toThrow('/jsonapi/display/display: its pages repeat 1 of 3 resources')
  })

  it('says so when it reads none of a type and cannot go past the first page', async () => {
    const lines: string[] = []
    const routes = (path: string) => {
      if (path === '/jsonapi') return { body: { links: { self: { href: 'x' }, 'view--view': { href: 'http://x.test/jsonapi/view/view' } } } }
      if (path === `/jsonapi/view/view${LIMIT}`) return { body: { data: [], links: { next: { href: 'http://x.test/jsonapi/view/view?page%5Boffset%5D=50&page%5Blimit%5D=50' } } } }
      if (path.includes('page%5Boffset%5D')) return { status: 500, body: { errors: [{ detail: 'array_slice(): Argument #2 ($offset) must be of type int, string given' }] } }
      return undefined
    }
    await build(routes, { log: (line) => lines.push(line) })
    expect(lines).toContain('  view--view: nothing readable, and a second page the site cannot serve, left out')
  })

  it('stops when the site refuses the build\'s token, rather than leave out every type read after it', async () => {
    const routes = (path: string) => {
      if (path === '/jsonapi') return { body: { links: { self: { href: 'x' }, 'node--page': { href: 'http://x.test/jsonapi/node/page' } } } }
      if (path === `/jsonapi/node/page${LIMIT}`) return { status: 401, body: { errors: [{ status: '401' }] } }
      return undefined
    }
    await expect(build(routes)).rejects.toThrow('answered 401 with the recording\'s token: the snapshot would lack node--page.')
  })

  it('leaves no recording of an earlier build behind', async () => {
    const out = mkdtempSync(join(tmpdir(), 'crawl-'))
    const oracleOut = `${out}.oracle`
    mkdirSync(oracleOut, { recursive: true })
    writeFileSync(join(oracleOut, 'reads.json.gz'), 'old')
    writeFileSync(join(oracleOut, 'writes.json.gz'), 'old')
    const { manifest } = await build((path) => (path === '/jsonapi' ? { body: { links: {} } } : undefined), {}, out)
    expect(existsSync(join(oracleOut, 'reads.json.gz'))).toBe(false)
    expect(existsSync(join(oracleOut, 'writes.json.gz'))).toBe(false)
    expect(manifest.oracle).toBeUndefined()
  })

  it('leaves out Simple OAuth\'s tokens, whatever their bundle, as they hold each token\'s identifier', async () => {
    const token = { type: 'oauth2_token--access_token', id: 't', attributes: { client_id: 'build', value: 'secret' } }
    const { out } = await build((path) => {
      if (path === '/jsonapi') return { body: { links: { 'oauth2_token--access_token': { href: '/jsonapi/oauth2_token/access_token' } } } }
      if (path === `/jsonapi/oauth2_token/access_token${LIMIT}`) return { body: { data: [token], links: {} } }
      return undefined
    })
    expect(existsSync(join(out, 'resources/en/oauth2_token--access_token.json.gz'))).toBe(false)
  })

  it('leaves out a type it is told to', async () => {
    const { out } = await build(site({ admin: [], visitor: [] }), { skipTypes: ['user--user'] })
    expect(existsSync(join(out, 'resources/en/user--user.json.gz'))).toBe(false)
  })
})


describe('the password grant probe', () => {
  it('reads an answer the grant gave as installed, and the refusal of a missing grant as not', () => {
    expect(passwordGrantInstalled(200, '{"access_token":"t"}')).toBe(true)
    expect(passwordGrantInstalled(400, '{"error":"invalid_grant"}')).toBe(true)
    expect(passwordGrantInstalled(400, '{"error":"unsupported_grant_type","hint":"Grant type is not installed."}')).toBe(false)
  })

  it('stops the build on an answer that says neither', () => {
    expect(() => passwordGrantInstalled(401, '{"error":"invalid_client"}')).toThrow('The password grant probe got 401')
    expect(() => passwordGrantInstalled(500, '<html>')).toThrow('The password grant probe got 500')
  })

  it('reads a refused client as the grant installed, when the client does not list the grant', () => {
    expect(passwordGrantInstalled(401, '{"error":"invalid_client"}', false)).toBe(true)
    expect(passwordGrantInstalled(400, '{"error":"unsupported_grant_type"}', false)).toBe(false)
  })

  type Identities = NonNullable<Parameters<typeof crawl>[0]['identities']>
  const identities = (grants: Identities['consumers'][number]['grants']): Identities => ({
    accounts: [{ name: 'editor', password: 'editor', roles: [] }],
    consumers: [{ clientId: 'reader', secret: 'reader', confidential: true, grants, user: 'editor' }],
  })
  const probe = async (options: Partial<Parameters<typeof crawl>[0]>, answer: Answer) => {
    const asked: string[] = []
    const { server, base } = await drupal(site({ admin: [], visitor: [] }), (form) => {
      if (form.get('grant_type') !== 'password') return undefined
      asked.push(form.get('client_id') || '')
      return answer
    })
    servers.push(server)
    const out = mkdtempSync(join(tmpdir(), 'crawl-'))
    await crawl({ baseUrl: base, out, preset: 't', languages: { en: '' }, defaultLanguage: 'en', drupal: { core: '11', profile: 'x', modules: {} }, auth: { tokenUrl: `${base}/oauth/token`, clientId: 'c', clientSecret: 's' }, log: () => undefined, ...options })
    return { asked, recorded: read(out, 'identities.json') as { passwordGrant?: boolean } }
  }

  it('asks the site even when no client lists the grant, and records its refusal', async () => {
    const { asked, recorded } = await probe({ identities: identities(['client_credentials']) }, { status: 400, body: { error: 'unsupported_grant_type' } })
    expect(asked).toEqual(['reader'])
    expect(recorded.passwordGrant).toBe(false)
  })

  it('records the grant installed when the site refuses only the client that does not list it', async () => {
    const { recorded } = await probe({ identities: identities(['client_credentials']) }, { status: 401, body: { error: 'invalid_client' } })
    expect(recorded.passwordGrant).toBe(true)
  })

  it('records nothing about the grant when no client can ask', async () => {
    const { asked, recorded } = await probe({ identities: { accounts: [], consumers: [] } }, { body: { access_token: 't' } })
    expect(asked).toEqual([])
    expect('passwordGrant' in recorded).toBe(false)
  })
})

describe('a site with Canvas Headless', () => {
  const canvasSite = (path: string, _admin?: boolean): Answer | undefined => {
    if (path === '/jsonapi') return { body: { links: { 'canvas_page--canvas_page': { href: '/jsonapi/canvas_page/canvas_page' }, 'node--page': { href: '/jsonapi/node/page' } } } }
    if (path === `/jsonapi/canvas_page/canvas_page${LIMIT}`) return { body: { data: [{ type: 'canvas_page--canvas_page', id: 'p', attributes: { drupal_internal__id: 3, path: { alias: '/canvas' } } }], links: {} } }
    if (path === `/jsonapi/node/page${LIMIT}`) return { body: { data: [{ type: 'node--page', id: 'n', attributes: { drupal_internal__nid: 5 } }], links: {} } }
    if (path.startsWith('/canvas/content-api?requestUri=')) return decodeURIComponent(path.split('=')[1]!) === '/decoupled-drupal-mock/not-found' ? { status: 404, body: { title: 'Not Found' } } : { body: { content: path } }
    if (path.startsWith('/canvas/content-api/entity?') || path === '/canvas/api/v0/site-data') return { body: { path } }
    return undefined
  }

  it('records the content API for every path the router was asked, a Canvas page\'s own path among them, and a path no site has', async () => {
    const { out } = await build(canvasSite)
    const routes = read(out, 'recorded/routes.json.gz') as Record<string, { status: number }>
    for (const path of ['/', '/canvas', '/page/3', '/node/5']) {
      expect(routes).toHaveProperty([`GET /canvas/content-api?requestUri=${encodeURIComponent(path)}`])
      expect(routes).toHaveProperty([`GET /router/translate-path?path=${encodeURIComponent(path)}`])
    }
    expect(routes[`GET /canvas/content-api?requestUri=${encodeURIComponent('/decoupled-drupal-mock/not-found')}`]).toMatchObject({ status: 404 })
    expect(routes).toHaveProperty(['GET /canvas/api/v0/site-data'])
    expect(routes).toHaveProperty(['GET /canvas/content-api/entity?id=3&type=canvas_page'])
    expect(routes).toHaveProperty(['GET /canvas/content-api/entity?id=5&type=node'])
  })

  it('records a type a visitor reads but may not filter, as JSON:API\'s query guard answers that filter with nothing', async () => {
    const { out } = await build((path, admin) => {
      if (path.startsWith('/jsonapi/canvas_page/canvas_page?filter')) return { body: { data: [], links: {} } }
      if (path.startsWith('/jsonapi/node/page?filter')) return { body: { data: [{ type: 'node--page', id: 'n' }], links: {} } }
      return canvasSite(path, admin)
    })
    const access = read(out, 'access/en.json.gz') as Record<string, { unfilterable?: true }>
    expect(access['canvas_page--canvas_page']?.unfilterable).toBe(true)
    expect(access['node--page']?.unfilterable).toBeUndefined()
  })

  it('signs the preview account in and records the drafts its token reads, the assertion\'s claims and a refused token', async () => {
    const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
    const claims = { iss: 'site', aud: '/oauth/token', sub: '2', use: 'activation', path: '/', renewUrl: 'https://drupal.test/canvas-headless/renew' }
    const asked: string[] = []
    const signedOut: string[] = []
    let revoked = false
    const { out } = await build((path, admin, headers = {}) => {
      if (path === '/user/login?_format=json') return { body: { csrf_token: 'c', logout_token: 'lt' }, headers: { 'set-cookie': 'SESSabc=1; path=/' } }
      // Drupal's logout takes the token login gave for it, not the session's CSRF token.
      if (path.startsWith('/user/logout')) {
        signedOut.push(`${String(headers.cookie)} ${new URLSearchParams(path.split('?')[1]).get('token')}`)
        // Signing out revokes the preview token, as Simple OAuth does.
        revoked = path.includes('token=lt')
        return path.includes('token=lt') ? { status: 204, body: '', raw: true } : { status: 403, body: { message: '\'csrf_token\' URL query argument is invalid.' } }
      }
      if (path === '/session/token') return { body: 'csrf', raw: true }
      if (path.startsWith('/canvas-headless/assertion')) {
        asked.push(`${String(headers.cookie)} ${String(headers['x-csrf-token'])}`)
        return { body: { assertion: `${part({ typ: 'canvas-headless-preview-assertion+jwt', alg: 'RS256' })}.${part(claims)}.sig` } }
      }
      if (path.startsWith('/canvas-headless/renew')) return { status: 302, body: '', raw: true, headers: { location: 'http://127.0.0.1:3000/api/draft?assertion=a.b.c' } }
      if (path.startsWith('/user/logout')) return { status: 204, body: '', raw: true }
      if (path.startsWith('/canvas/content-api') && headers.authorization === 'Bearer decoupled.drupal.mock') return { status: 401, body: { title: 'Unauthorized' } }
      if (path.startsWith('/canvas/content-api') && headers.authorization === 'Bearer t' && revoked) return { status: 401, body: { title: 'Unauthorized' } }
      if (path.startsWith('/canvas/content-api?requestUri=%2Fcanvas') && headers.authorization === 'Bearer t') return { body: { content: 'draft' } }
      return canvasSite(path, admin)
    }, { identities: { accounts: [{ name: 'editor', password: 'editor' }], consumers: [] }, canvasPreview: { account: 'editor' } })
    expect(asked).toEqual(['SESSabc=1 csrf'])
    expect(signedOut).toEqual(['SESSabc=1 lt'])
    const routes = read(out, 'recorded/routes.json.gz') as Record<string, { status: number, body: unknown }>
    expect(routes['GET /canvas/content-api?requestUri=%2Fcanvas#preview']?.body).toEqual({ content: 'draft' })
    expect(routes['GET /canvas/content-api?requestUri=%2Fcanvas']?.body).toEqual({ content: '/canvas/content-api?requestUri=%2Fcanvas' })
    expect(routes).toHaveProperty(['GET /canvas/content-api/entity?id=3&type=canvas_page#preview'])
    expect(routes['GET /canvas/content-api#unauthorized']?.status).toBe(401)
    expect(routes['POST /canvas-headless/assertion#claims']?.body).toEqual({ header: { typ: 'canvas-headless-preview-assertion+jwt', alg: 'RS256' }, claims, draftUrl: 'http://127.0.0.1:3000/api/draft' })
  })

  it('signs in again when the preview token lapses mid-crawl, and stops when a fresh one is refused too', async () => {
    const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
    const preview = (refuse: (token: string) => boolean, logout: (token: string) => number = () => 204) => {
      let issued = 0
      let logins = 0
      // Each sign-in's logout token, in the order the build signs out with them.
      const signedOut: string[] = []
      const site = (path: string, admin?: boolean, headers: Record<string, string | string[] | undefined> = {}): Answer | undefined => {
        if (path === '/user/login?_format=json') return { body: { logout_token: `lt${++logins}` }, headers: { 'set-cookie': 'SESSabc=1; path=/' } }
        if (path === '/session/token') return { body: 'csrf', raw: true }
        if (path.startsWith('/canvas-headless/assertion')) return { body: { assertion: `${part({ typ: 'p' })}.${part({ sub: '2' })}.sig` } }
        if (path.startsWith('/canvas-headless/renew')) return { status: 302, body: '', raw: true, headers: { location: 'http://127.0.0.1:3000/api/draft' } }
        if (path.startsWith('/user/logout')) {
          const used = new URLSearchParams(path.split('?')[1]).get('token')!
          signedOut.push(used)
          return { status: logout(used), body: '', raw: true }
        }
        const token = String(headers.authorization || '').replace('Bearer ', '')
        if (path.startsWith('/canvas/content-api') && (token === 'decoupled.drupal.mock' || (token.startsWith('p') && refuse(token)))) return { status: 401, body: { title: 'Unauthorized' } }
        if (path.startsWith('/canvas/content-api?requestUri=%2Fcanvas') && token.startsWith('p')) return { body: { content: `draft by ${token}` } }
        return canvasSite(path, admin)
      }
      // Each preview sign-in redeems an assertion for a new token. The build's own token is the default.
      const token = (form: URLSearchParams) => form.get('grant_type')?.endsWith('jwt-bearer') ? { body: { access_token: `p${++issued}` } } : undefined
      return { site, token, signedOut }
    }
    const options = { identities: { accounts: [{ name: 'editor', password: 'editor' }], consumers: [] }, canvasPreview: { account: 'editor' } }
    // The first preview token lapses before the crawl reaches /canvas.
    const lapsing = preview((token) => token === 'p1')
    const { out } = await build(lapsing.site, options, undefined, lapsing.token)
    const routes = read(out, 'recorded/routes.json.gz') as Record<string, { status: number, body: unknown }>
    expect(routes['GET /canvas/content-api?requestUri=%2Fcanvas#preview']?.body).toEqual({ content: 'draft by p2' })
    expect(Object.entries(routes).filter(([key, entry]) => key.endsWith('#preview') && entry.status === 401)).toEqual([])
    expect(lapsing.signedOut).toEqual(['lt1', 'lt2'])
    // A crawl that stops still signs out every session it opened.
    const refusing = preview(() => true)
    await expect(build(refusing.site, options, undefined, refusing.token)).rejects.toThrow('refused a preview token issued a moment before')
    expect(refusing.signedOut).toEqual(['lt1', 'lt2'])
    // One refused sign-out stops the build, after every other session has been signed out too.
    const stuck = preview((token) => token === 'p1', (token) => (token === 'lt1' ? 403 : 204))
    await expect(build(stuck.site, options, undefined, stuck.token)).rejects.toThrow('/user/logout answered 403 to editor')
    expect(stuck.signedOut).toEqual(['lt1', 'lt2'])
  })

  it('signs the preview account out when the redemption fails, and stops when Drupal refuses the sign-out', async () => {
    const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
    const signedOut: string[] = []
    const site = (logout: number) => (path: string, admin?: boolean): Answer | undefined => {
      if (path === '/user/login?_format=json') return { body: { logout_token: 'lt' }, headers: { 'set-cookie': 'SESSabc=1; path=/' } }
      if (path === '/session/token') return { body: 'csrf', raw: true }
      if (path.startsWith('/canvas-headless/assertion')) return { body: { assertion: `${part({ typ: 'p' })}.${part({ sub: '2' })}.sig` } }
      if (path.startsWith('/canvas-headless/renew')) return { status: 302, body: '', raw: true, headers: { location: 'http://127.0.0.1:3000/api/draft' } }
      if (path.startsWith('/user/logout')) {
        signedOut.push(path)
        return { status: logout, body: '', raw: true }
      }
      return canvasSite(path, admin)
    }
    const options = { identities: { accounts: [{ name: 'editor', password: 'editor' }], consumers: [] }, canvasPreview: { account: 'editor' } }
    const refused = (form: URLSearchParams) => form.get('grant_type')?.endsWith('jwt-bearer') ? { body: { error_description: 'Token signature mismatch' } } : undefined
    await expect(build(site(204), options, undefined, refused)).rejects.toThrow('The preview assertion could not be redeemed: Token signature mismatch.')
    expect(signedOut).toEqual(['/user/logout?_format=json&token=lt'])
    await expect(build(site(403), options)).rejects.toThrow('/user/logout answered 403')
    // Both failures are told: the one that stopped the build, and the session left open.
    const lines: string[] = []
    await expect(build(site(403), { ...options, log: (line) => lines.push(line) }, undefined, refused)).rejects.toThrow('The preview assertion could not be redeemed')
    expect(lines).toContain('/user/logout answered 403 to editor: the session would stay open.')
  })

  it('stops when the preview account has no password to sign in with', async () => {
    await expect(build(canvasSite, { identities: { accounts: [{ name: 'editor' }], consumers: [] }, canvasPreview: { account: 'editor' } })).rejects.toThrow('canvasPreview names editor, which has no password in identities.')
  })

  it('records none of it on a site whose content API does not answer', async () => {
    const { out } = await build((path, admin) => path.startsWith('/canvas/') ? undefined : canvasSite(path, admin))
    expect(Object.keys(read(out, 'recorded/routes.json.gz') as object).filter((key) => key.includes('/canvas/'))).toEqual([])
  })
})

describe('a language with a prefix', () => {
  const node = (title: string) => ({ type: 'node--a', id: 'n', attributes: { title } })
  /** Drupal's dynamic page cache, as Dashi on Drupal CMS 2.2.9 has it: after a visitor's `/jsonapi`, `/es/jsonapi` answers with its links. */
  const cached = (stale = false) => {
    let english = stale
    return (path: string): Answer | undefined => {
      if (path === '/jsonapi') english = true
      for (const lang of ['', '/es']) {
        if (path === `${lang}/jsonapi`) return { body: { links: { 'node--a': { href: `${english ? '' : lang}/jsonapi/node/a` } } } }
        if (path === `${lang}/jsonapi/node/a${LIMIT}`) return { body: { data: [node(lang ? 'Hola' : 'Hello')], links: {} } }
      }
      return undefined
    }
  }

  it('reads its index before the default language\'s, so the cache cannot answer it with another language\'s links', async () => {
    const { out } = await build(cached(), { languages: { en: '', es: 'es' } })
    expect((read(out, 'resources/es/node--a.json.gz') as Array<{ attributes: { title: string } }>)[0]!.attributes.title).toBe('Hola')
    expect((read(out, 'index/es.json') as { links: Record<string, { href: string }> }).links['node--a']!.href).toContain('/es/jsonapi/node/a')
  })

  it('fails the build when the index links outside its own language, rather than record one language as another', async () => {
    await expect(build(cached(true), { languages: { en: '', es: 'es' } })).rejects.toThrow(/\/es\/jsonapi links node--a to \/jsonapi\/node\/a/)
  })

  /**
   * Umami's interface language follows the account's own language before the prefix, and so does every configuration
   * translation. A visitor reads `/es` in Spanish. An account that prefers English reads it in English.
   */
  const preferring = (langcode: string | undefined) => (path: string, admin: boolean): Answer | undefined => {
    for (const lang of ['', '/es']) {
      const language = (admin && langcode) || (lang ? 'es' : 'en')
      const headers = { 'content-language': language }
      if (path === `${lang}/jsonapi`) return { headers, body: { links: { 'field_config--field_config': { href: `${lang}/jsonapi/field_config/field_config` } } } }
      if (path === `${lang}/jsonapi/field_config/field_config${LIMIT}`) return { headers, body: { data: [{ type: 'field_config--field_config', id: 'f', attributes: { label: language === 'es' ? 'Dificultad' : 'Difficulty' } }], links: {} } }
    }
    return undefined
  }

  it('records a language\'s configuration in that language when the build\'s account has no language of its own', async () => {
    const { out } = await build(preferring(undefined), { languages: { en: '', es: 'es' } })
    expect((read(out, 'resources/es/field_config--field_config.json.gz') as Array<{ attributes: { label: string } }>)[0]!.attributes.label).toBe('Dificultad')
  })

  it('records how the site detects the interface language, so the engine answers a signed-in account as it does', async () => {
    const interfaceOrder = ['language-user-admin', 'language-user', 'language-url', 'language-selected']
    const { manifest, out } = await build(preferring(undefined), { languages: { en: '', es: 'es' }, negotiation: { interface: interfaceOrder } })
    expect(manifest.negotiation).toEqual({ interface: interfaceOrder })
    expect((JSON.parse(readFileSync(join(out, 'manifest.json'), 'utf8')) as Manifest).negotiation).toEqual({ interface: interfaceOrder })
    expect((await build(preferring(undefined), { languages: { en: '', es: 'es' } })).manifest).not.toHaveProperty('negotiation')
  })

  it('fails the build when Drupal answers the build\'s account in another language, rather than record one as the other', async () => {
    await expect(build(preferring('en'), { languages: { en: '', es: 'es' } })).rejects.toThrow(/\/es\/jsonapi\/field_config\/field_config\?page%5Blimit%5D=50 answered in en, not es\. The likely cause is the preferred language of the account that the recording reads as\. Take it off with `vendor\/bin\/drush --uri='http:\/\/127\.0\.0\.1:\d+' php:eval '.*load\(<uid>\)->set\("preferred_langcode", ""\)->save\(\);'` on the site, where `<uid>` is the id of the account, and record again\.$/)
  })

  it('says what to change when Drupal answers a visitor\'s read in another language', async () => {
    // A site that detects a visitor's language before the URL, such as from the browser, answers /es in English.
    const browser = (path: string, admin: boolean) => (admin ? preferring(undefined)(path, true) : preferring('en')(path, true))
    await expect(build(browser, { languages: { en: '', es: 'es' } })).rejects.toThrow(/answered in en, not es\. Put URL detection first in the site's language detection, and record again\./)
  })
  it('reads a list on in its own language when Drupal links the next page in another', async () => {
    // Drupal caches a page of a type that is the same in every language once, with the links of whoever asked first.
    const shared = (path: string): Answer | undefined => {
      for (const lang of ['', '/es']) {
        const headers = { 'content-language': lang ? 'es' : 'en' }
        const list = `${lang}/jsonapi/file/file`
        if (path === `${lang}/jsonapi`) return { headers, body: { links: { 'file--file': { href: list } } } }
        if (path === `${list}${LIMIT}`) return { headers, body: { data: [{ type: 'file--file', id: 'a' }], links: { next: { href: '/jsonapi/file/file?page%5Boffset%5D=50&page%5Blimit%5D=50' } } } }
        if (path === `${list}?page%5Boffset%5D=50&page%5Blimit%5D=50`) return { headers, body: { data: [{ type: 'file--file', id: 'b' }], links: {} } }
      }
      return undefined
    }
    const { out } = await build(shared, { languages: { en: '', es: 'es' } })
    expect((read(out, 'resources/es/file--file.json.gz') as Array<{ id: string }>).map(({ id }) => id)).toEqual(['a', 'b'])
  })
})
