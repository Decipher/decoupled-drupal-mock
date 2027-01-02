import { createServer } from 'node:http'
import type { IncomingHttpHeaders, Server } from 'node:http'

/** A request as the server got it. */
export interface Seen { method: string, url: string, headers: IncomingHttpHeaders, body: string }
/** What it answers. A body that is no string is sent as JSON. One that hangs sends nothing, or no end of its body. */
export interface Answer { status?: number, headers?: Record<string, string>, body?: unknown, hangs?: 'before' | 'half way' }

const servers: Server[] = []

/** Closes every server the tests started. */
export const closeServers = (): void => { for (const server of servers.splice(0)) { server.close(); server.closeAllConnections() } }

/** Starts a server on loopback. It keeps every request it gets before it answers it. */
export const serve = async (answer: (request: Seen) => Answer | undefined): Promise<{ base: string, seen: Seen[] }> => {
  const seen: Seen[] = []
  const server = createServer((request, response) => {
    let body = ''
    request.on('data', (chunk) => { body += chunk })
    request.on('end', () => {
      const got = { method: request.method!, url: request.url!, headers: request.headers, body }
      seen.push(got)
      const { status = 200, headers = {}, body: sent = '', hangs } = answer(got) ?? { status: 404, body: {} }
      const json = typeof sent !== 'string'
      if (hangs === 'before') return
      response.writeHead(status, { ...(json ? { 'content-type': 'application/vnd.api+json' } : {}), ...headers })
      if (hangs) { response.write('{'); return }
      response.end(json ? JSON.stringify(sent) : sent)
    })
  })
  servers.push(server)
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  return { base: `http://127.0.0.1:${(server.address() as { port: number }).port}`, seen }
}

/** The method and the URL of each request. */
export const lines = (seen: Seen[]): string[] => seen.map(({ method, url }) => `${method} ${url}`)
