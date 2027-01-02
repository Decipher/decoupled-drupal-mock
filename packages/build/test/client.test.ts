import { createServer } from 'node:http'
import type { Server } from 'node:http'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createClient } from '../src/site/client'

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
    const response = await createClient(base).request('/node/1?_format=json', { method: 'POST', headers: { 'x-csrf-token': 'c' }, body: 'sent', redirect: 'manual' })
    expect(response.status).toBe(302)
    expect(seen).toHaveLength(1)
    expect(seen[0]).toMatchObject({ method: 'POST', url: '/node/1?_format=json', body: 'sent' })
    expect(seen[0]!.headers['x-csrf-token']).toBe('c')
  })

  it('sends a request to a full URL, which need not be on the site', async () => {
    const { base, seen } = await site('{}')
    await createClient('http://site.invalid').send(`${base}/oauth/token`, { method: 'POST', body: new URLSearchParams({ grant_type: 'client_credentials' }) })
    expect(seen[0]).toMatchObject({ method: 'POST', url: '/oauth/token', body: 'grant_type=client_credentials' })
  })

  it('reads a path with or without its leading slash, and lets a caller replace the accept header', async () => {
    const { base, seen } = await site()
    const { get } = createClient(base)
    await get('/jsonapi')
    await get('jsonapi', { accept: 'text/html', cookie: 'a=b' })
    expect(seen.map(({ method, url }) => `${method} ${url}`)).toEqual(['GET /jsonapi', 'GET /jsonapi'])
    expect(seen[0]!.headers.accept).toBe('application/vnd.api+json, application/json;q=0.9, */*;q=0.8')
    expect(seen[1]!.headers).toMatchObject({ accept: 'text/html', cookie: 'a=b' })
  })

  it('parses a JSON answer, and keeps its bare content type and the headers it is told to keep', async () => {
    const { base } = await site('{"data":[]}', { 'content-type': 'application/vnd.api+json; charset=utf-8', 'content-language': 'es', 'x-other': 'dropped' }, 404)
    expect(await createClient(base).get('/jsonapi', {}, ['content-language', 'cache-control'])).toEqual({ status: 404, headers: { 'content-type': 'application/vnd.api+json', 'content-language': 'es' }, body: { data: [] } })
  })

  it('gives any other answer as text, with an empty content type where the site sends none', async () => {
    const { base } = await site('{"not":"parsed"}')
    expect(await createClient(base).get('/session/token')).toEqual({ status: 200, headers: { 'content-type': '' }, body: '{"not":"parsed"}' })
  })

  it('names the URL of a read that fails, and passes on the failure of any other request', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('no route'))
    const client = createClient('http://site.invalid')
    await expect(client.get('/jsonapi')).rejects.toThrow('GET http://site.invalid/jsonapi: no route')
    await expect(client.request('/jsonapi')).rejects.toThrow(/^no route$/)
  })
})
