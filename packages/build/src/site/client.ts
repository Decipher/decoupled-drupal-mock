/**
 * The requests a build sends to the Drupal it records. It owns `fetch`: every request goes through `send`, and nothing
 * else in the crawl calls `fetch`. It reads answers and decides nothing about them.
 */

/** An answer as the crawl reads it: the headers kept, and the body parsed where it is JSON. */
export interface SiteAnswer {
  status: number
  headers: Record<string, string>
  body: unknown
}

export interface SiteClient {
  /** Sends a request to a full URL, such as the token endpoint a config names. Every other method here sends through it. */
  send: (url: string, init?: RequestInit) => Promise<Response>
  /** Sends a request to a path on the site, put after the base URL as it is. */
  request: (path: string, init?: RequestInit) => Promise<Response>
  /** Reads a path on the site, with or without its leading slash. `keep` names the headers kept beyond the content type. */
  get: (path: string, headers?: Record<string, string>, keep?: string[]) => Promise<SiteAnswer>
}

/**
 * The client for one site.
 *
 * @param base - The site's URL, with no trailing slash.
 */
export const createClient = (base: string): SiteClient => {
  // The one place a request leaves from.
  const send: SiteClient['send'] = (url, init) => fetch(url, init)

  const request: SiteClient['request'] = (path, init) => send(`${base}${path}`, init)

  const get: SiteClient['get'] = async (path, headers = {}, keep = []) => {
    const url = path.startsWith('/') ? `${base}${path}` : `${base}/${path}`
    const response = await send(url, { headers: { accept: 'application/vnd.api+json, application/json;q=0.9, */*;q=0.8', ...headers } }).catch((err: unknown) => { throw new Error(`GET ${url}: ${(err as Error).message}`) })
    const text = await response.text()
    const type = response.headers.get('content-type') || ''
    const body: unknown = type.includes('json') ? JSON.parse(text) : text
    const kept = Object.fromEntries(keep.flatMap((name) => { const value = response.headers.get(name); return value === null ? [] : [[name, value]] }))
    return { status: response.status, headers: { 'content-type': type.split(';')[0]!.trim(), ...kept }, body }
  }

  return { send, request, get }
}
