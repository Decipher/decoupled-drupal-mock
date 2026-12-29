import { afterEach, describe, expect, it, vi } from 'vitest'
import { createClient } from '../src/site/client'
import { ReadOnlyError, SiteBusyError, TokenRefusedError } from '../src/site/errors'
import { familyOf, tableOf, totalsOf } from '../src/site/ledger'
import { getSteady } from '../src/record/pages'
import { closeServers, lines, serve } from './serve'
import type { Answer, Seen } from './serve'

afterEach(() => {
  vi.restoreAllMocks()
  closeServers()
})

/** A site that gives every request one answer, and keeps what it was asked. */
const site = (body = '', headers: Record<string, string> = {}, status = 200): ReturnType<typeof serve> => serve(() => ({ status, headers, body }))

describe('the site client', () => {
  it('sends a request to a path on the site as it is given', async () => {
    const { base, seen } = await site('', { location: '/elsewhere' }, 302)
    const response = await createClient(base, { mode: 'authoring' }).request('/node/1?_format=json', { method: 'POST', headers: { 'x-csrf-token': 'c' }, body: 'sent', redirect: 'manual' })
    expect(response.status).toBe(302)
    expect(seen).toHaveLength(1)
    expect(seen[0]).toMatchObject({ method: 'POST', url: '/node/1?_format=json', body: 'sent' })
    expect(seen[0]!.headers['x-csrf-token']).toBe('c')
  })

  it('sends a request to a full URL, which need not be on the site', async () => {
    const { base, seen } = await site('{}')
    await createClient('http://site.invalid', { mode: 'authoring' }).send(`${base}/oauth/token`, { method: 'POST', body: new URLSearchParams({ grant_type: 'client_credentials' }) })
    expect(seen[0]).toMatchObject({ method: 'POST', url: '/oauth/token', body: 'grant_type=client_credentials' })
  })

  it('reads a path with or without its leading slash, and lets a caller replace the accept header', async () => {
    const { base, seen } = await site()
    const { get } = createClient(base, { mode: 'authoring' })
    await get('/jsonapi')
    await get('jsonapi', { accept: 'text/html', cookie: 'a=b' })
    expect(seen.map(({ method, url }) => `${method} ${url}`)).toEqual(['GET /jsonapi', 'GET /jsonapi'])
    expect(seen[0]!.headers.accept).toBe('application/vnd.api+json, application/json;q=0.9, */*;q=0.8')
    expect(seen[1]!.headers).toMatchObject({ accept: 'text/html', cookie: 'a=b' })
  })

  it('parses a JSON answer, and keeps its bare content type and the headers it is told to keep', async () => {
    const { base } = await site('{"data":[]}', { 'content-type': 'application/vnd.api+json; charset=utf-8', 'content-language': 'es', 'x-other': 'dropped' }, 404)
    expect(await createClient(base, { mode: 'authoring' }).get('/jsonapi', {}, ['content-language', 'cache-control'])).toEqual({ status: 404, headers: { 'content-type': 'application/vnd.api+json', 'content-language': 'es' }, body: { data: [] } })
  })

  it('gives any other answer as text, with an empty content type where the site sends none', async () => {
    const { base } = await site('{"not":"parsed"}')
    expect(await createClient(base, { mode: 'authoring' }).get('/session/token')).toEqual({ status: 200, headers: { 'content-type': '' }, body: '{"not":"parsed"}' })
  })

  it('names the URL of a read that fails, and passes on the failure of any other request', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('no route'))
    const client = createClient('http://site.invalid', { mode: 'authoring' })
    await expect(client.get('/jsonapi')).rejects.toThrow(/^GET \/jsonapi: no route$/)
    await expect(client.request('/jsonapi')).rejects.toThrow(/^GET \/jsonapi: no route$/)
  })

  it('says why no answer came, where Node keeps the reason apart, and names a read that stops half way', async () => {
    const refused = Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } })
    const fetched = vi.spyOn(globalThis, 'fetch').mockRejectedValue(refused)
    const client = createClient('http://site.invalid', { mode: 'authoring' })
    await expect(client.get('/jsonapi')).rejects.toThrow(/^GET \/jsonapi: fetch failed \(ECONNREFUSED\)$/)
    fetched.mockResolvedValue({ status: 200, headers: new Headers(), text: () => Promise.reject(new TypeError('terminated')) } as Response)
    await expect(client.get('/jsonapi?token=hush')).rejects.toThrow(/^GET \/jsonapi: terminated$/)
  })

  it('names a read whose JSON does not parse, and leaves its body out', async () => {
    const { base } = await site('{"access_token": hush}', { 'content-type': 'application/json' })
    await expect(createClient(base, { mode: 'authoring' }).get('/jsonapi')).rejects.toThrow(/^GET \/jsonapi answered with a body that is not the JSON it says it is\.$/)
  })
})

/** Credentials for a token URL on a site. */
const credentials = (base: string) => ({ tokenUrl: `${base}/oauth/token`, clientId: 'build', clientSecret: 'hush' })

describe('a read-only client', () => {
  it.each(['POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS', 'post', 'patch'])('refuses a %s before it leaves, naming the method and the path', async (method) => {
    const { base, seen } = await site()
    const client = createClient(base, { mode: 'read-only', access: credentials(base) })
    const refused = client.request('/user/logout?token=hush', { method, headers: { authorization: 'Bearer hush' } })
    await expect(refused).rejects.toThrow(`${method.toUpperCase()} /user/logout was refused before it was sent`)
    await expect(refused).rejects.toBeInstanceOf(ReadOnlyError)
    await expect(refused).rejects.not.toThrow('hush')
    expect(seen).toEqual([])
    expect(client.ledger()).toEqual([])
  })

  it('sends a GET, a HEAD and its own token request', async () => {
    const { base, seen } = await site('{"access_token":"t"}')
    const client = createClient(base, { mode: 'read-only', access: credentials(base) })
    await client.requestToken()
    await client.request('/jsonapi')
    await client.request('/jsonapi', { method: 'HEAD' })
    expect(lines(seen)).toEqual(['POST /oauth/token', 'GET /jsonapi', 'HEAD /jsonapi'])
  })

  it('refuses a POST to the token URL that is not its own, as it could be a sign-in with a password', async () => {
    const { base, seen } = await site()
    const client = createClient(base, { mode: 'read-only', access: credentials(base) })
    await expect(client.send(`${base}/oauth/token`, { method: 'POST', body: new URLSearchParams({ grant_type: 'password' }) })).rejects.toBeInstanceOf(ReadOnlyError)
    expect(seen).toEqual([])
  })

  it('follows no redirect of its token request, which would send the secret to another URL', async () => {
    const { base, seen } = await site('', { location: '/elsewhere' }, 307)
    await expect(createClient(base, { mode: 'read-only', access: credentials(base) }).requestToken()).rejects.toThrow('The token request failed: the token URL answered 307, a redirect. Set it to the URL it leads to.')
    expect(lines(seen)).toEqual(['POST /oauth/token'])
  })
})

describe('the build\'s token', () => {
  /** A site whose tokens each answer a number of reads, then 401. It gives `t1`, then `t2` and so on. */
  const expiring = async (reads: number) => {
    let issued = 0
    const left = new Map<string, number>()
    const found = await serve(({ url, headers }: Seen): Answer => {
      if (url === '/oauth/token') {
        left.set(`Bearer t${++issued}`, reads)
        return { body: { access_token: `t${issued}` } }
      }
      const uses = left.get(headers.authorization ?? '')
      if (uses === undefined) return { status: headers.authorization ? 401 : 200, body: {} }
      left.set(headers.authorization!, uses - 1)
      return uses > 0 ? { body: {} } : { status: 401, body: {} }
    })
    return { ...found, tokens: () => found.seen.map(({ url, headers }) => (url === '/oauth/token' ? 'token request' : headers.authorization ?? 'visitor')) }
  }

  it('is asked for with the credentials and the scope, and sent only with the headers it gives', async () => {
    const { base, seen, tokens } = await expiring(9)
    const client = createClient(base, { mode: 'read-only', access: { ...credentials(base), scope: 'all' } })
    expect(client.authorized()).toEqual({})
    await client.requestToken()
    await client.get('/jsonapi', client.authorized())
    await client.get('/jsonapi')
    expect(seen[0]!.body).toBe('grant_type=client_credentials&client_id=build&client_secret=hush&scope=all')
    expect(tokens()).toEqual(['token request', 'Bearer t1', 'visitor'])
  })

  it('is renewed on a 401 and the request sent again, also for a caller that kept the old headers', async () => {
    const { base, seen, tokens } = await expiring(1)
    const client = createClient(base, { mode: 'read-only', access: credentials(base) })
    await client.requestToken()
    const kept = { ...client.authorized(), 'accept-language': 'en' }
    for (const path of ['/a', '/b', '/c']) expect((await client.get(path, kept)).status).toBe(200)
    expect(tokens()).toEqual(['token request', 'Bearer t1', 'Bearer t1', 'token request', 'Bearer t2', 'Bearer t2', 'token request', 'Bearer t3'])
    expect(seen.at(-1)!.headers['accept-language']).toBe('en')
    expect(client.authorized()).toEqual({ authorization: 'Bearer t3' })
    expect(client.ledger()[0]).toEqual({ method: 'POST', path: '/oauth/token', count: 3 })
  })

  it('stops the build at a second 401, with what to check', async () => {
    const { base, tokens } = await expiring(0)
    const client = createClient(base, { mode: 'authoring', access: credentials(base) })
    await client.requestToken()
    const refused = client.request('/jsonapi/node/page/1?a=b', { method: 'DELETE', headers: client.authorized() })
    await expect(refused).rejects.toThrow('DELETE /jsonapi/node/page/1 answered 401 with the recording\'s token. A new token was refused too.')
    await expect(refused).rejects.toBeInstanceOf(TokenRefusedError)
    expect(tokens()).toEqual(['token request', 'Bearer t1', 'token request', 'Bearer t2'])
  })

  it('stops the build at the first 401 when it was given as it is, and sends no POST', async () => {
    const { base, tokens } = await expiring(0)
    const client = createClient(base, { mode: 'read-only', access: { token: 'given' } })
    await client.requestToken()
    const refused = client.get('/jsonapi', client.authorized())
    await expect(refused).rejects.toThrow('GET /jsonapi answered 401 with the recording\'s token. The token was given to the recording, which cannot renew it.')
    await expect(refused).rejects.not.toThrow(/Bearer|given'/)
    expect(tokens()).toEqual(['Bearer given'])
  })

  it('has nothing to do with a 401 to a visitor or to another token', async () => {
    const { base, tokens } = await expiring(1)
    const client = createClient(base, { mode: 'read-only', access: credentials(base) })
    await client.requestToken()
    expect((await client.get('/canvas', { authorization: 'Bearer preview' })).status).toBe(401)
    expect(tokens()).toEqual(['token request', 'Bearer preview'])
  })

  it('names what the site said when it gives none', async () => {
    const { base } = await site('{"error":"invalid_client","error_description":"Client authentication failed"}', {}, 401)
    await expect(createClient(base, { mode: 'read-only', access: credentials(base) }).requestToken()).rejects.toThrow('The token request failed: Client authentication failed.')
    const page = await site('<html>', {}, 404)
    await expect(createClient(page.base, { mode: 'read-only', access: credentials(page.base) }).requestToken()).rejects.toThrow(`The token request failed: ${page.base}/oauth/token answered 404 with no JSON object. Check that it is the site's token URL.`)
  })
})

describe('the waits of a client', () => {
  const NOW = Date.parse('2026-01-01T00:00:00Z')

  /** A client whose waits are only listed, against a site that gives its answers in turn and then the last one again. */
  const waiting = async (answers: Answer[], options: { delayMs?: number, mode?: 'read-only' | 'authoring' } = {}) => {
    const left = [...answers]
    const { base, seen } = await serve(() => (left.length > 1 ? left.shift() : left[0] ?? { body: { access_token: 't' } }))
    const waits: number[] = []
    const client = createClient(base, { mode: 'read-only', access: credentials(base), sleep: async (ms) => { waits.push(ms) }, now: () => NOW, ...options })
    return { base, client, seen, waits }
  }
  const busy = (status: number, retryAfter?: string): Answer => ({ status, body: {}, ...(retryAfter === undefined ? {} : { headers: { 'retry-after': retryAfter } }) })

  it('are none by default', async () => {
    const { client, waits } = await waiting([])
    for (const path of ['/a', '/b']) await client.get(path)
    expect(waits).toEqual([])
  })

  it('are the delay before every request but the first, the token request among them', async () => {
    const { client, waits } = await waiting([], { delayMs: 40 })
    await client.requestToken()
    for (const path of ['/a', '/b']) await client.get(path)
    expect(waits).toEqual([40, 40])
  })

  it.each([429, 503])('double after a %i up to a limit, until the site answers', async (status) => {
    const { client, seen, waits } = await waiting([...Array<Answer>(6).fill(busy(status)), { body: { data: [] } }])
    expect(await client.get('/jsonapi')).toMatchObject({ status: 200, body: { data: [] } })
    expect(waits).toEqual([500, 1000, 2000, 4000, 8000, 10000])
    expect(lines(seen)).toEqual(Array(7).fill('GET /jsonapi'))
    expect(client.ledger()).toEqual([{ method: 'GET', path: '/jsonapi', count: 7 }])
  })

  it('are never shorter than the delay', async () => {
    const { client, waits } = await waiting([busy(503), busy(503), { body: {} }], { delayMs: 700 })
    await client.get('/jsonapi')
    expect(waits).toEqual([700, 1000])
  })

  it.each([
    ['the seconds the site asks for', '5', 5000],
    ['until the date the site names', 'Thu, 01 Jan 2026 00:02:00 GMT', 120000],
    ['the client\'s own for a date in the past', 'Thu, 01 Jan 2026 00:00:00 GMT', 500],
    ['the client\'s own for less than it', '0', 500],
    ['the client\'s own for a header that says nothing', 'soon', 500],
  ])('are %s', async (_, header, wait) => {
    const { client, waits } = await waiting([busy(429, header), { body: {} }])
    await client.get('/jsonapi')
    expect(waits).toEqual([wait])
  })

  it('end at a site that stays busy, which is asked seven times and no more', async () => {
    const limited = await waiting([busy(429)])
    await expect(limited.client.get('/jsonapi?token=hush')).rejects.toThrow('GET /jsonapi was sent 7 times and still answered 429. Set a longer `politeness.delayMs`, and record again.')
    const down = await waiting([busy(503)])
    // The reader of collections tries a failed page again, and does not start over on this one.
    await expect(getSteady(down.client, '/jsonapi/node/page', {}, [])).rejects.toBeInstanceOf(SiteBusyError)
    expect(down.seen).toHaveLength(7)
  })

  it('are not begun when the site asks for more than five minutes', async () => {
    const { client, seen, waits } = await waiting([busy(503, '301')])
    await expect(client.get('/jsonapi')).rejects.toThrow('GET /jsonapi answered 503 and asked for a wait of 301 seconds, more than the 300 the recording gives it.')
    expect(seen).toHaveLength(1)
    expect(waits).toEqual([])
  })

  it('are not begun either where a 503 that stays would be the answer, as the next request would not wait', async () => {
    const { client, seen, waits } = await waiting([busy(503, '301')])
    await expect(client.get('/x', {}, [], { keepUnavailable: true })).rejects.toBeInstanceOf(SiteBusyError)
    expect(seen).toHaveLength(1)
    expect(waits).toEqual([])
  })

  it('end after three tries where a 503 that stays is the answer, and a 429 never is', async () => {
    const down = await waiting([busy(503)])
    expect((await getSteady(down.client, '/x', {}, [], { keepUnavailable: true })).status).toBe(503)
    expect(down.waits).toEqual([500, 1000])
    expect(down.seen).toHaveLength(3)
    const limited = await waiting([busy(429)])
    await expect(getSteady(limited.client, '/x', {}, [], { keepUnavailable: true })).rejects.toBeInstanceOf(SiteBusyError)
  })

  it('are for a token request too, whose body is sent again', async () => {
    const { client, seen } = await waiting([busy(503), { body: { access_token: 't' } }])
    await client.requestToken()
    expect(seen).toHaveLength(2)
    expect(seen[1]!.body).toBe(seen[0]!.body)
  })

  it('are for a write that got a 429 and not for one that got a 503, which may have been done', async () => {
    const limited = await waiting([busy(429), { status: 201, body: {} }], { mode: 'authoring' })
    expect((await limited.client.request('/jsonapi/node/page', { method: 'POST', body: '{}' })).status).toBe(201)
    expect(limited.seen.map(({ body }) => body)).toEqual(['{}', '{}'])
    const down = await waiting([busy(503)], { mode: 'authoring' })
    expect((await down.client.request('/jsonapi/node/page', { method: 'POST', body: '{}' })).status).toBe(503)
    expect(down.seen).toHaveLength(1)
  })

  it('are real time without a test\'s own', async () => {
    const { base } = await site()
    const client = createClient(base, { mode: 'read-only', delayMs: 30 })
    await client.get('/a')
    const start = performance.now()
    await client.get('/b')
    expect(performance.now() - start).toBeGreaterThanOrEqual(29)
  })
})

describe('the ledger', () => {
  it('counts what was sent by method and family, in both modes, and gives a copy', async () => {
    const { base } = await site()
    const client = createClient(base, { mode: 'authoring' })
    await client.get('/jsonapi/node/page?page%5Blimit%5D=50')
    await client.get('/jsonapi/node/page?page%5Boffset%5D=0')
    await client.request('/jsonapi/node/page', { method: 'post' })
    const expected = [{ method: 'GET', path: '/jsonapi/node/page?page', count: 2 }, { method: 'POST', path: '/jsonapi/node/page', count: 1 }]
    expect(client.ledger()).toEqual(expected)
    client.ledger()[0]!.count = 9
    expect(client.ledger()).toEqual(expected)
  })

  it.each([
    ['/', '/'],
    ['/es/jsonapi/node/page/3F0c2a8e-6b1d-4c7e-9a52-1d2e3f4a5b6c', '/es/jsonapi/node/page/{uuid}'],
    ['/node/12/edit', '/node/{id}/edit'],
    ['/jsonapi/node/page?sort=id&filter%5Btitle%5D=hush&filter[uid]=2', '/jsonapi/node/page?filter&sort'],
    ['/user/logout?_format=json&token=hush', '/user/logout?_format&token'],
    [`/user/reset/1/2/${'aB3_'.repeat(10)}-/login`, '/user/reset/{id}/{id}/{value}/login'],
    ['/sites/default/files/2026-01/a.png?style=hush', '/sites/default/files/{file}?style'],
  ])('puts %s in the family %s', (path, family) => {
    expect(familyOf('http://site.test', `http://site.test${path}`)).toBe(family)
    expect(familyOf('http://site.test/drupal', `http://site.test/drupal${path}`)).toBe(family)
  })

  it('names nothing of a request for a file, wherever that leads', () => {
    const folder = '/assets/public/'
    for (const [path, family] of [['/assets/public/a.png?hush=1', '/assets/public/{file}'], ['/people/hush.png?hush=1', '/{file}'], ['/hush/assets/public/a.png', '/{file}']]) {
      expect(familyOf('http://site.test/drupal', `http://site.test/drupal${path!}`, folder)).toBe(family)
    }
    expect(familyOf('http://site.test/drupal', 'http://site.test/hush.png', folder)).toBe('http://site.test/{file}')
  })

  it('keeps the origin of a URL that is not below the site', () => {
    expect(familyOf('http://site.test/drupal', 'http://site.test/drupal')).toBe('/')
    expect(familyOf('http://site.test/drupal', 'http://site.test/drupals/1')).toBe('http://site.test/drupals/{id}')
    expect(familyOf('http://site.test', 'http://login.test/oauth/token')).toBe('http://login.test/oauth/token')
  })
})

describe('the table of what was sent', () => {
  const entries = [
    { method: 'POST', path: '/oauth/token', count: 2 },
    { method: 'GET', path: '/jsonapi', count: 1 },
    { method: 'GET', path: '/en/jsonapi/node/page?filter', count: 30 },
    { method: 'GET', path: '/en/jsonapi/block/block?page', count: 4 },
    { method: 'HEAD', path: 'https://cdn.test/a/b/c', count: 1 },
    { method: 'DELETE', path: '/en/jsonapi/node/page/{uuid}', count: 1 },
  ]

  it('puts reads together by the start of their path, and keeps the whole path of anything else', () => {
    expect(tableOf(entries)).toEqual([
      'Requests sent:',
      '      2  POST    /oauth/token',
      '      1  GET     /jsonapi',
      '     34  GET     /en/jsonapi/...',
      '      1  HEAD    https://cdn.test/a/b/...',
      '      1  DELETE  /en/jsonapi/node/page/{uuid}',
    ])
    expect(totalsOf(entries)).toEqual({ reads: 36, others: 3 })
  })

  it('is empty when nothing was sent', () => {
    expect(tableOf([])).toEqual([])
  })
})
