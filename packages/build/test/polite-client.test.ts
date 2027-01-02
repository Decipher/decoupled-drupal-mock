/** How a client spares the site: when it stops, where it goes and what it asks for once. Every site here is on loopback. */

import { afterEach, describe, expect, it } from 'vitest'
import { createClient, SKIPPED } from '../src/site/client'
import type { ClientOptions } from '../src/site/client'
import { OffSiteError, RequestCapError, SiteError, StopRuleError, TokenRefusedError } from '../src/site/errors'
import { failureOf } from '../src/exit'
import { closeServers, lines, serve } from './serve'
import type { Answer, Seen } from './serve'

afterEach(closeServers)

/** A client that waits for nothing, and a clock that goes on by what each answer is said to take. */
const start = async (answer: (request: Seen, count: number) => (Answer & { ms?: number }) | undefined, options: Partial<ClientOptions> = {}) => {
  let time = 0
  let count = 0
  const site = await serve((request) => {
    const given = answer(request, ++count)
    time += given?.ms ?? 1
    return given
  })
  const client = createClient(site.base, { mode: 'read-only', sleep: () => Promise.resolve(), now: () => time, ...options })
  return { ...site, client }
}
const ok = (): Answer => ({ body: { data: [] } })
const failureOfRead = async (read: Promise<unknown>): Promise<Error> => read.then(() => { throw new Error('it was read') }, (err: unknown) => err as Error)

describe('the cap on requests', () => {
  it('stops before the request past it, retries, redirects and the token request among those counted', async () => {
    const { base, seen, client } = await start(({ url }, count) => {
      if (url === '/oauth/token') return { body: { access_token: 't' } }
      if (count === 2) return { status: 429, body: '' }
      return url === '/old' ? { status: 301, headers: { location: '/new' }, body: '' } : ok()
    }, { maxRequests: 5 })
    const capped = createClient(base, { mode: 'read-only', maxRequests: 5, sleep: () => Promise.resolve(), access: { tokenUrl: `${base}/oauth/token`, clientId: 'c', clientSecret: 's' } })
    await capped.requestToken()
    await capped.get('/a')
    await capped.get('/old')
    const err = await failureOfRead(capped.get('/jsonapi/node/page?filter%5Ba%5D=hush'))
    expect(err).toBeInstanceOf(RequestCapError)
    expect(err.message).toBe('Stopped by `politeness.maxRequests`: 5 requests were sent, and the next one would be GET /jsonapi/node/page?filter. A run that meets its cap measures the site, and leaves no snapshot.')
    expect(lines(seen)).toEqual(['POST /oauth/token', 'GET /a', 'GET /a', 'GET /old', 'GET /new'])
    expect(failureOf(err).code).toBe(4)
    expect(client.ledger()).toEqual([])
  })

  it('is met by no run that sends as many as it allows', async () => {
    const { seen, client } = await start(ok, { maxRequests: 2 })
    for (const path of ['/a', '/b']) await client.get(path)
    expect(seen).toHaveLength(2)
  })

  it('waits for nothing once it is met', async () => {
    const waits: number[] = []
    const { client } = await start(ok, { maxRequests: 1, delayMs: 40, sleep: async (ms) => { waits.push(ms) } })
    await client.get('/a')
    await failureOfRead(client.get('/b'))
    expect(waits).toEqual([])
  })
})

describe('the stop rules', () => {
  const failing = (status: number): Answer => ({ status, body: {} })

  it('stop at the first 503 and do not try it again, also where a caller would keep one', async () => {
    const { seen, client } = await start(() => failing(503), { stopOn503: true })
    const err = await failureOfRead(client.get('/jsonapi/node/page?page%5Boffset%5D=0', {}, [], { keepUnavailable: true }))
    expect(err).toBeInstanceOf(StopRuleError)
    expect(err.message).toBe('Stopped by `politeness.stopOn503`: the site answered 503. The last request was GET /jsonapi/node/page?page, number 1 of this run.')
    expect(seen).toHaveLength(1)
    expect(failureOf(err).code).toBe(2)
  })

  it('stop at a site in trouble: failures in a row, and then one of what had answered before', async () => {
    const statuses = [200, 500, 502, 200, 500, 502, 504, 502]
    const { seen, client } = await start((_, count) => failing(statuses[count - 1]!), { stopAfterErrors: 3, askOnce: true })
    for (const path of ['/a', '/b', '/c', '/d', '/e', '/f']) await client.get(path)
    const err = await failureOfRead(client.get('/g'))
    expect(err).toBeInstanceOf(StopRuleError)
    expect(err.message).toBe('Stopped by `politeness.stopAfterErrors`: 3 requests in a row failed, the last with 504. A request that had answered before then failed too, with 502. The last request was GET /a, number 8 of this run.')
    expect(lines(seen).slice(-2)).toEqual(['GET /g', 'GET /a'])
  })

  it('go on past broken routes beside a site that still answers, which is asked with what no cache keeps', async () => {
    const { seen, client } = await start(({ url }) => {
      if (url.startsWith('/broken')) return failing(500)
      return { ...ok(), headers: { 'cache-control': url === '/session/token' ? 'no-cache, private' : 'public' } }
    }, { stopAfterErrors: 3, delayMs: 5 })
    for (const path of ['/a', '/session/token', '/b', '/broken/1', '/broken/2', '/broken/3', '/c', '/broken/4', '/broken/5']) await client.get(path)
    expect(lines(seen).slice(5, 8)).toEqual(['GET /broken/3', 'GET /session/token', 'GET /c'])
    expect(seen).toHaveLength(10)
    expect(client.summary()).toContain('  Checks that the site still answers, after failures in a row: 1')
    expect(client.summary()).toContain('  Waits: 9 between requests (0.0 s), 0 to send one again (0.0 s)')
  })

  it('stop at a site that answers what is small and fails all the rest', async () => {
    const { seen, client } = await start(({ url }) => (url === '/a' ? ok() : failing(500)), { stopAfterErrors: 2 })
    await client.get('/a')
    for (let count = 1; count < 8; count++) await client.get(`/${count}`)
    expect((await failureOfRead(client.get('/8'))).message).toBe('Stopped by `politeness.stopAfterErrors`: 8 requests in a row failed, the last with 500, though the site still answers a small request. The last request was GET /{id}, number 12 of this run.')
    expect(lines(seen).filter((line) => line === 'GET /a')).toHaveLength(4)
  })

  it('check with no credentials, and with no other host than the site', async () => {
    const { seen, client } = await start(({ url }) => (url === '/bad' ? failing(500) : ok()), { stopAfterErrors: 1, access: { token: 'given' } })
    await client.get('/admin-read', client.authorized())
    await client.get('/a')
    await client.get('/bad')
    expect(seen.map(({ url, headers }) => [url, headers.authorization])).toEqual([['/admin-read', 'Bearer given'], ['/a', undefined], ['/bad', undefined], ['/a', undefined]])
  })

  it('count the check among the requests of the cap, and take a 503 to it for what it is', async () => {
    const capped = await start(({ url }) => (url === '/bad' ? failing(500) : ok()), { stopAfterErrors: 1, maxRequests: 2 })
    await capped.client.get('/a')
    expect(await failureOfRead(capped.client.get('/bad'))).toBeInstanceOf(RequestCapError)
    expect(capped.seen).toHaveLength(2)
    const down = await start((_, count) => failing([200, 500][count - 1] ?? 503), { stopAfterErrors: 1 })
    await down.client.get('/a')
    expect(await failureOfRead(down.client.get('/bad'))).toBeInstanceOf(StopRuleError)
    expect(down.seen).toHaveLength(3)
  })

  it('count no answer as a failure, and stop where nothing had answered', async () => {
    const client = createClient('http://127.0.0.1:1', { mode: 'read-only', stopAfterErrors: 2 })
    expect(await failureOfRead(client.request('/a'))).not.toBeInstanceOf(StopRuleError)
    expect((await failureOfRead(client.request('/b'))).message).toMatch(/2 requests in a row failed, the last with no answer, and none had answered before/)
  })

  it('hold for a client that writes, where they are set', async () => {
    const { client } = await start((_, count) => failing(count > 1 ? 500 : 200), { mode: 'authoring', stopAfterErrors: 2 })
    for (const path of ['/a', '/b']) await client.get(path)
    expect(await failureOfRead(client.request('/c', { method: 'POST' }))).toBeInstanceOf(StopRuleError)
  })

  it('stop at slow answers in a row, and not at one', async () => {
    const times = [9000, 3000, 3001, 3001, 3000, 3001, 3001, 3001]
    const { seen, client } = await start((_, count) => ({ ...ok(), ms: times[count - 1]! }), { stopAfterSlow: 3 })
    for (const path of ['/a', '/b', '/c', '/d', '/e', '/f', '/g']) await client.get(path)
    expect((await failureOfRead(client.get('/h'))).message).toBe('Stopped by `politeness.stopAfterSlow`: 3 answers in a row took longer than 3000 ms. The last request was GET /h, number 8 of this run.')
    expect(seen).toHaveLength(8)
  })

  it('take another time for slow', async () => {
    const { client } = await start(() => ({ ...ok(), ms: 11 }), { stopAfterSlow: 1, slowMs: 10 })
    expect((await failureOfRead(client.get('/a'))).message).toMatch(/1 answers in a row took longer than 10 ms/)
  })

  it('leave a 429 to be waited for', async () => {
    const { seen, client } = await start((_, count) => (count < 5 ? { status: 429, body: '' } : ok()), { stopOn503: true, stopAfterErrors: 3, stopAfterSlow: 5 })
    expect((await client.get('/a')).status).toBe(200)
    expect(seen).toHaveLength(5)
  })

  it('are off where nothing sets them', async () => {
    const { client } = await start(() => ({ ...failing(500), ms: 9000 }))
    for (let count = 0; count < 9; count++) expect((await client.get(`/${count}`)).status).toBe(500)
  })
})

describe('a read-only client and other hosts', () => {
  it('never follows a redirect to one, and gives it as it is, with where it leads', async () => {
    const other = await serve(ok)
    const { seen, client } = await start(() => ({ status: 302, headers: { location: `${other.base}/jsonapi#top` }, body: '' }))
    expect(await client.get('/jsonapi')).toEqual({ status: 302, headers: { 'content-type': '', location: `${other.base}/jsonapi` }, body: '' })
    expect((await client.request('/sites/default/files/a.png')).status).toBe(302)
    expect(other.seen).toEqual([])
    expect(seen).toHaveLength(2)
  })

  it('takes another scheme or port for another host, and a URL without a scheme too', async () => {
    for (const location of ['https://127.0.0.1/a', '//elsewhere.test/a', 'http://127.0.0.1:1/a']) {
      const { client } = await start(() => ({ status: 301, headers: { location }, body: '' }))
      expect(await client.get('/')).toMatchObject({ status: 301, headers: { location: expect.stringContaining('/a') } })
    }
  })

  it('refuses a request to one before it leaves, also through a path that names a host', async () => {
    const other = await serve(ok)
    const client = createClient('http://site.test', { mode: 'read-only' })
    const err = await failureOfRead(client.send(`${other.base}/a?token=hush`))
    expect(err).toBeInstanceOf(OffSiteError)
    expect(err.message).toBe(`A GET to ${other.base} was refused before it was sent: this recording only reads http://site.test.`)
    expect(failureOf(err).code).toBe(4)
    await expect(client.request(`@${other.base.slice(7)}/a`)).rejects.toBeInstanceOf(OffSiteError)
    expect(other.seen).toEqual([])
  })

  it('follows a redirect on the site itself, with its headers, and paces and counts each step', async () => {
    const waits: number[] = []
    const { seen, client } = await start(({ url }) => (url === '/a' ? { status: 301, headers: { location: 'b?c=1' }, body: '' } : { headers: { 'x-end': url }, body: 'end' }), { delayMs: 40, sleep: async (ms) => { waits.push(ms) } })
    expect(await client.get('/a', { 'accept-language': 'es' }, ['x-end'])).toEqual({ status: 200, headers: { 'content-type': '', 'x-end': '/b?c=1' }, body: 'end' })
    expect(seen.map(({ url, headers }) => [url, headers['accept-language']])).toEqual([['/a', 'es'], ['/b?c=1', 'es']])
    expect(waits).toEqual([40])
    expect(client.ledger()).toEqual([{ method: 'GET', path: '/a', count: 1 }, { method: 'GET', path: '/b?c', count: 1 }])
  })

  it('stops at a redirect without end, and gives one that says nothing of where to', async () => {
    const round = await start(({ url }) => ({ status: 302, headers: { location: url === '/a' ? '/b' : '/a' }, body: '' }))
    await expect(round.client.get('/a')).rejects.toThrow('GET /a is redirected without end.')
    expect(round.seen).toHaveLength(2)
    const long = await start((_, count) => ({ status: 302, headers: { location: `/${count}` }, body: '' }))
    await expect(long.client.get('/a')).rejects.toBeInstanceOf(SiteError)
    expect(long.seen).toHaveLength(21)
    const bare = await start(() => ({ status: 302, body: '' }))
    expect(await bare.client.get('/a')).toEqual({ status: 302, headers: { 'content-type': '' }, body: '' })
  })

  it('leaves the redirects of a client that writes to Node, as before', async () => {
    const { seen, client } = await start(({ url }) => (url === '/a' ? { status: 302, headers: { location: '/b' }, body: '' } : { body: 'end' }), { mode: 'authoring' })
    expect(await client.get('/a')).toMatchObject({ status: 200, body: 'end' })
    expect(seen).toHaveLength(2)
    expect(client.ledger()).toHaveLength(1)
  })
})

describe('the paths a config skips', () => {
  const skipPaths = ['/user/', '/admin']

  it.each(['/user/login', '/user', '/user/', '/USER/1', '/%75ser/1', '//user/1', '/es/user/1', '/index.php/user/1', '/index.php/es/user/1', '/x/../user/1', '/admin/content?page=1'])('leave out %s, and send nothing', async (path) => {
    const { base, seen } = await start(ok)
    const client = createClient(base, { mode: 'read-only', skipPaths, prefixes: ['', 'es'] })
    expect(await client.get(path)).toEqual({ status: SKIPPED, headers: { 'content-type': '' }, body: '' })
    expect(client.skipped()).toHaveLength(1)
    expect(client.ledger()).toEqual([])
    expect(seen).toEqual([])
  })

  it.each(['/users', '/jsonapi/user/user', '/fr/user/1', '/router/translate-path?path=/user/1', '/%E0%A4%A'])('leave %s in', async (path) => {
    const { base, seen } = await start(ok)
    await createClient(base, { mode: 'read-only', skipPaths, prefixes: ['', 'es'] }).get(path)
    expect(seen).toHaveLength(1)
  })

  it('are below the site\'s own directory', async () => {
    const { base, seen } = await start(ok)
    const client = createClient(`${base}/drupal`, { mode: 'read-only', skipPaths })
    expect((await client.get('/user/1')).status).toBe(SKIPPED)
    expect(seen).toEqual([])
  })

  it.each(['/%64rupal/user/login', '/Drupal//user/login', '/drupal/%75ser', '/drupal/index.php/user/1'])('are found below that directory where a redirect leads to %s', async (location) => {
    const { base, seen } = await start(() => ({ status: 302, headers: { location }, body: '' }))
    const client = createClient(`${base}/drupal`, { mode: 'read-only', skipPaths })
    expect((await client.get('/a')).status).toBe(SKIPPED)
    expect(lines(seen)).toEqual(['GET /drupal/a'])
  })

  it('hold for where a redirect leads too', async () => {
    const { seen, client } = await start(() => ({ status: 302, headers: { location: '/user/login?destination=/a' }, body: '' }), { skipPaths })
    expect((await client.get('/a')).status).toBe(SKIPPED)
    expect(lines(seen)).toEqual(['GET /a'])
    expect(client.skipped()).toEqual([{ method: 'GET', path: '/user/login?destination', count: 1 }])
  })
})

describe('a client that asks for each URL once', () => {
  it('answers a repeat from this run, whichever headers it keeps, and counts it', async () => {
    const { seen, client } = await start((_, count) => ({ headers: { 'content-type': 'application/json', 'x-count': String(count) }, body: `{"count":${count}}` }), { askOnce: true, delayMs: 5 })
    const first = await client.get('/a')
    expect(await client.get('/a', {}, ['x-count'])).toEqual({ ...first, headers: { ...first.headers, 'x-count': '1' } })
    expect(await (await client.request('/a')).json()).toEqual({ count: 1 })
    expect(seen).toHaveLength(1)
    expect(client.summary()).toContain('  Answered from this run, and not sent: 2')
    expect(client.summary()).toContain('  Waits: 0 between requests (0.0 s), 0 to send one again (0.0 s)')
  })

  it('holds a failure, a redirect and an answer without a body too', async () => {
    const answers: Record<string, Answer> = { '/bad': { status: 500, body: {} }, '/none': { status: 204 }, '/old': { status: 301, headers: { location: '/none' }, body: '' } }
    const { seen, client } = await start(({ url }) => answers[url], { askOnce: true })
    for (const [path, status] of [['/bad', 500], ['/bad', 500], ['/old', 204], ['/old', 204], ['/none', 204]] as const) expect((await client.get(path)).status).toBe(status)
    expect(lines(seen)).toEqual(['GET /bad', 'GET /old', 'GET /none'])
  })

  it('asks again as someone else, by another method and for what it was told to forget', async () => {
    const { seen, client } = await start(ok, { askOnce: true, access: { token: 'given' } })
    await client.get('/a')
    await client.get('/a', client.authorized())
    await client.get('/a', client.authorized())
    await client.get('/a', { authorization: 'Bearer other' })
    await client.request('/a', { method: 'HEAD' })
    await client.request('/file', undefined, { forget: true })
    await client.request('/file', undefined, { forget: true })
    expect(seen.map(({ method, url, headers }) => [method, url, headers.authorization])).toEqual([
      ['GET', '/a', undefined], ['GET', '/a', 'Bearer given'], ['GET', '/a', 'Bearer other'], ['HEAD', '/a', undefined], ['GET', '/file', undefined], ['GET', '/file', undefined],
    ])
  })

  it('does not take a refused token\'s 401 for the answer, and knows its own answers after a renewal', async () => {
    let issued = 0
    const { base, seen } = await start(({ url, headers }) => {
      if (url === '/oauth/token') return { body: { access_token: `t${++issued}` } }
      return headers.authorization === 'Bearer t1' && url === '/b' ? { status: 401, body: {} } : ok()
    })
    const client = createClient(base, { mode: 'read-only', askOnce: true, access: { tokenUrl: `${base}/oauth/token`, clientId: 'c', clientSecret: 's' } })
    await client.requestToken()
    for (const path of ['/a', '/b', '/a']) expect((await client.get(path, client.authorized())).status).toBe(200)
    expect(lines(seen)).toEqual(['POST /oauth/token', 'GET /a', 'GET /b', 'POST /oauth/token', 'GET /b'])
    const given = createClient(base, { mode: 'read-only', askOnce: true, access: { token: 't1' } })
    await expect(given.get('/b', given.authorized())).rejects.toBeInstanceOf(TokenRefusedError)
  })

  it('is never one that writes, which has to see what its writes changed', async () => {
    const { seen, client } = await start(ok, { askOnce: true, mode: 'authoring' })
    await client.get('/a')
    await client.get('/a')
    expect(client.asksOnce).toBe(false)
    expect(seen).toHaveLength(2)
  })
})

describe('a request for a public file', () => {
  it('is not named when the site is checked with it, or is sent on without end', async () => {
    const files = '/assets/public/'
    const { client } = await start(({ url }, count) => url === '/assets/public/jane.png' ? count === 1 ? ok() : { status: 429, headers: { 'retry-after': '900' }, body: '' } : { status: 500, body: {} }, { stopAfterErrors: 2 })
    await client.request('/assets/public/jane.png', undefined, { files })
    await client.get('/a')
    const stopped = await client.get('/b').catch((err: unknown) => String(err))
    expect(stopped).toContain('GET /assets/public/{file}')
    expect(stopped).not.toContain('jane')
    const { client: turning } = await start(({ url }) => ({ status: 302, headers: { location: url }, body: '' }))
    await expect(turning.request('/jane.png', undefined, { files })).rejects.toThrow('GET /{file} is redirected without end.')
  })
})

describe('what a client says of itself and of its requests', () => {
  it('is the name it is given, on the token request too, and Node\'s own without one', async () => {
    const { base, seen } = await start(() => ({ body: { access_token: 't' } }))
    const access = { tokenUrl: `${base}/oauth/token`, clientId: 'c', clientSecret: 's' }
    const named = createClient(base, { mode: 'read-only', userAgent: 'recorder/1', access })
    await named.requestToken()
    await named.get('/a', { 'accept-language': 'es' })
    await createClient(base, { mode: 'authoring' }).get('/a')
    expect(seen.map(({ headers }) => headers['user-agent'])).toEqual(['recorder/1', 'recorder/1', 'node'])
    expect(seen[1]!.headers['accept-language']).toBe('es')
    expect(seen[0]!.body).toContain('client_credentials')
  })

  it('is a summary of the times, the sizes, the answers and the waits', async () => {
    const answers: Array<Answer & { ms: number }> = [
      { ms: 40, body: 'x'.repeat(1500) }, { ms: 10, status: 404, body: 'x' }, { ms: 2500, status: 429, body: '' }, { ms: 20, body: 'x'.repeat(2_000_000) },
    ]
    const { client } = await start((_, count) => answers[count - 1], { delayMs: 250 })
    expect(client.summary()).toEqual([])
    for (const path of ['/a', '/b']) await client.get(path)
    expect(client.summary()[1]).toBe('  Time: median 25 ms, slowest 40 ms (GET /a)')
    await client.get('/sites/default/files/c.png?hush=1')
    expect(client.summary()).toEqual([
      'Requests in all: 4. Answers: 2xx 2, 4xx 2.',
      '  Time: median 30 ms, slowest 2500 ms (GET /sites/default/files/{file}?hush)',
      '  Size: 2.0 MB in all, largest 2.0 MB (GET /sites/default/files/{file}?hush), once decompressed',
      '  Waits: 2 between requests (0.5 s), 1 to send one again (0.5 s)',
    ])
  })
})

describe('the time a request gets', () => {
  const late = 'no whole answer after 50 ms, which is what `politeness.timeoutMs` gives a request'
  const later = (): Promise<void> => new Promise((done) => { setTimeout(done, 100) })
  const hanging = (hangs: 'before' | 'half way', options: Partial<ClientOptions> = {}) => start(({ url }) => (url === '/ok' ? ok() : { hangs, headers: { 'content-type': 'application/json' } }), { timeoutMs: 50, ...options })

  it.each(['before', 'half way'] as const)('ends one that hangs %s, and counts it as a failure', async (hangs) => {
    const { seen, client } = await hanging(hangs, { stopAfterErrors: 2 })
    await client.get('/ok')
    const err = await failureOfRead(client.get('/a?hush'))
    expect(err).toBeInstanceOf(SiteError)
    expect(err.message).toBe(`GET /a: ${late}`)
    await failureOfRead(client.get('/b'))
    expect(lines(seen)).toEqual(['GET /ok', 'GET /a?hush', 'GET /b', 'GET /ok'])
    expect(client.summary()[0]).toBe('Requests in all: 4. Answers: 2xx 2, no answer 2.')
  })

  it('stops a run whose check hangs too', async () => {
    let up = true
    const { client } = await start(() => (up ? ok() : { hangs: 'before' }), { timeoutMs: 50, stopAfterErrors: 1 })
    await client.get('/a')
    up = false
    expect((await failureOfRead(client.get('/b'))).message).toMatch(/failed, the last with no answer. A request that had answered before then failed too, with no answer/)
  })

  it('holds for a client that writes, also while it reads the body', async () => {
    for (const hangs of ['before', 'half way'] as const) {
      const { client } = await hanging(hangs, { mode: 'authoring' })
      expect((await failureOfRead(client.get('/a'))).message).toBe(`GET /a: ${late}`)
    }
    // A body nobody reads ends with nobody told.
    const { client } = await hanging('half way', { mode: 'authoring' })
    expect((await client.request('/a')).status).toBe(200)
    await later()
  })

  it('does not end an answer that came in time, however late it is read', async () => {
    const { client } = await start(ok, { timeoutMs: 50 })
    const answer = await client.request('/a')
    await later()
    expect(await answer.json()).toEqual({ data: [] })
  })

  it('may be longer than a timer can wait', async () => {
    const { client } = await start(ok, { timeoutMs: 2 ** 40 })
    expect((await client.get('/a')).status).toBe(200)
  })
})
