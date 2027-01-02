/**
 * The token a build reads everything with. It owns the token's value and how a new one is asked for. It sends nothing
 * itself: the client gives it the one request it may make, and decides when to renew.
 */

import { SiteError } from './errors.ts'

/** A Simple OAuth client with the client credentials grant, which a token is asked for with. */
export interface Credentials { tokenUrl: string, clientId: string, clientSecret: string, scope?: string }

/** Where the build's token comes from: credentials to ask with, or a token given as it is, which cannot be renewed. */
export type BuildAccess = Credentials | { token: string }

export interface BuildToken {
  /** The header of a request the build sends as itself. None without a token. */
  authorized: () => Record<string, string>
  /** Whether a request carries the build's token, the one in use or one it had before. */
  carriedBy: (init: RequestInit | undefined) => boolean
  /** The request with the token in use, where it carries one from before a renewal. */
  current: (init: RequestInit | undefined) => RequestInit | undefined
  /** Whether a new token can be asked for. */
  renewable: boolean
  /** How many seconds the token in use was given for, where the site said. */
  lifetime: () => number | undefined
  /** Asks for a token and puts it in use. Without credentials it does nothing. */
  request: () => Promise<void>
}

/** Sends the token request. */
type PostToken = (url: string, init: RequestInit) => Promise<Response>

/** What the site gives for credentials: a token, and the seconds it lasts. */
interface Granted { token: string, seconds: number | undefined }

/** Asks the site for a token. */
const grant = async (post: PostToken, { tokenUrl, clientId, clientSecret, scope }: Credentials): Promise<Granted> => {
  const response = await post(tokenUrl, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret, ...(scope ? { scope } : {}) }) })
  if (response.status >= 300 && response.status < 400) throw new SiteError(`The token request failed: the token URL answered ${response.status}, a redirect. Set it to the URL it leads to.`)
  // An error page is no JSON. Its body is left out, as it could be anything.
  const granted = await response.json().catch(() => undefined) as { access_token?: string, expires_in?: unknown, error?: string, error_description?: string } | null | undefined
  if (!granted) {
    const { origin, pathname } = new URL(tokenUrl)
    throw new SiteError(`The token request failed: ${origin}${pathname} answered ${response.status} with no JSON object. Check that it is the site's token URL.`)
  }
  if (!granted.access_token) throw new SiteError(`The token request failed: ${granted.error_description || granted.error || response.status}.`)
  return { token: granted.access_token, seconds: typeof granted.expires_in === 'number' ? granted.expires_in : undefined }
}

/**
 * Keeps the build's token.
 *
 * @param access - Where it comes from, or nothing for a build that reads as a visitor.
 * @param post - Sends the token request.
 */
export const createBuildToken = (access: BuildAccess | undefined, post: PostToken): BuildToken => {
  const credentials = access && 'tokenUrl' in access ? access : undefined
  let header = access && 'token' in access ? `Bearer ${access.token}` : undefined
  // A caller may keep the headers it was given past a renewal, so an earlier token is known as the build's too.
  const known = new Set(header ? [header] : [])
  let lifetime: number | undefined
  const sent = (init: RequestInit | undefined): string | null => new Headers(init?.headers).get('authorization')
  return {
    authorized: () => (header ? { authorization: header } : {}),
    carriedBy: (init) => known.has(sent(init) ?? ''),
    current: (init) => {
      if (!header || sent(init) === header) return init
      const headers = new Headers(init?.headers)
      headers.set('authorization', header)
      return { ...init, headers }
    },
    renewable: !!credentials,
    lifetime: () => lifetime,
    request: async () => {
      if (!credentials) return
      const { token, seconds } = await grant(post, credentials)
      header = `Bearer ${token}`
      lifetime = seconds
      known.add(header)
    },
  }
}
