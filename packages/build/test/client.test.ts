import { createServer } from 'node:http'
import type { Server } from 'node:http'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createClient } from '../src/site/client'
import { ReadOnlyError } from '../src/site/errors'
import { familyOf } from '../src/site/ledger'

interface Seen { method: string | undefined, url: string | undefined, headers: Record<string, string | string[] | undefined>, body: string }

const servers: Server[] = []
afterEach(() => {
  vi.restoreAllMocks()
  for (const server of servers.splice(0)) server.close()
})

/** A site that gives every request one answer, and keeps what it was asked. */
const site = async (body = '', headers: Record<string, string> = {}, status = 200): Promise<{ base: string, seen: Seen[] }> => {
  const seen: Seen[] = []
  const server = createServer((request, response) => {
    let sent = ''
    request.on('data', (chunk) => { sent += chunk })
    request.on('end', () => {
      seen.push({ method: request.method, url: request.url, headers: request.headers, body: sent })
      response.writeHead(status, headers)
      response.end(body)
    })
  })
  servers.push(server)
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  return { base: `http://127.0.0.1:${(server.address() as { port: number }).port}`, seen }
}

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
    await expect(client.get('/jsonapi')).rejects.toThrow('GET http://site.invalid/jsonapi: no route')
    await expect(client.request('/jsonapi')).rejects.toThrow(/^no route$/)
  })
})

describe('a read-only client', () => {
  const tokenUrl = (base: string): string => `${base}/oauth/token`

  it.each(['POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS', 'post', 'patch'])('refuses a %s before it leaves, naming the method and the path', async (method) => {
    const { base, seen } = await site()
    const client = createClient(base, { mode: 'read-only', tokenUrl: tokenUrl(base) })
    const refused = client.request('/user/logout?token=hush', { method, headers: { authorization: 'Bearer hush' } })
    await expect(refused).rejects.toThrow(`${method.toUpperCase()} /user/logout was refused before it was sent`)
    await expect(refused).rejects.toBeInstanceOf(ReadOnlyError)
    await expect(refused).rejects.not.toThrow('hush')
    expect(seen).toEqual([])
    expect(client.ledger()).toEqual([])
  })

  it('sends a GET, a HEAD and a POST to the token URL', async () => {
    const { base, seen } = await site()
    const client = createClient(base, { mode: 'read-only', tokenUrl: tokenUrl(base) })
    await client.request('/jsonapi')
    await client.request('/jsonapi', { method: 'HEAD' })
    await client.send(tokenUrl(base), { method: 'POST' })
    expect(seen.map(({ method, url }) => `${method} ${url}`)).toEqual(['GET /jsonapi', 'HEAD /jsonapi', 'POST /oauth/token'])
  })

  it('refuses any other method to the token URL, any other form of that URL, and every POST without one', async () => {
    const { base, seen } = await site()
    const client = createClient(base, { mode: 'read-only', tokenUrl: tokenUrl(base) })
    await expect(client.send(tokenUrl(base), { method: 'DELETE' })).rejects.toBeInstanceOf(ReadOnlyError)
    await expect(client.send(`${tokenUrl(base)}?a=b`, { method: 'POST' })).rejects.toBeInstanceOf(ReadOnlyError)
    await expect(client.send(`${tokenUrl(base)}/revoke`, { method: 'POST' })).rejects.toBeInstanceOf(ReadOnlyError)
    await expect(createClient(base, { mode: 'read-only' }).send(tokenUrl(base), { method: 'POST' })).rejects.toBeInstanceOf(ReadOnlyError)
    expect(seen).toEqual([])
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

  it('keeps the origin of a URL that is not below the site', () => {
    expect(familyOf('http://site.test/drupal', 'http://site.test/drupal')).toBe('/')
    expect(familyOf('http://site.test/drupal', 'http://site.test/drupals/1')).toBe('http://site.test/drupals/{id}')
    expect(familyOf('http://site.test', 'http://login.test/oauth/token')).toBe('http://login.test/oauth/token')
  })
})
