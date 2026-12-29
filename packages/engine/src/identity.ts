import { base64url, randomBytes, randomUUID, sha256, toHex } from './bytes.js'
import type { Dump, Resource } from './types.js'

/** An account the mock signs in: a user of the dump, with the password its build gave it. */
export interface Account { name: string, password?: string, roles?: string[] }

/** A consumer, as Simple OAuth configures one. */
export interface Consumer {
  clientId: string
  secret?: string
  confidential?: boolean
  grants: Array<'client_credentials' | 'password' | 'authorization_code' | 'refresh_token'>
  /** The scopes the consumer may ask for, each giving a role. */
  scopes?: Record<string, string>
  /** The user a client credentials grant acts as. */
  user?: string
  pkce?: boolean
  /** The redirect URIs the consumer registered: an authorization request names one of them exactly. */
  redirectUris?: string[]
}

/** The identities a preset knows, from its build's configuration. */
export interface Identities {
  accounts: Account[]
  consumers: Consumer[]
  /** Whether the Drupal has the password grant installed. Simple OAuth 6 ships it as its own module, and without it a password grant is refused. Default true. */
  passwordGrant?: boolean
}

/** Who a request is, once its credentials are read. */
export interface Session {
  /** The user resource, or none for the anonymous user. */
  user?: Resource
  uid: number
  /** The role ids, `anonymous` or `authenticated` and the rest. */
  roles: string[]
  /** The scopes a token carried, which limit its roles. */
  scopes?: string[]
  /** The roles a user's token is limited between: those the user holds, and those its scopes name. */
  limits?: { held: string[], scoped: string[] }
  /** A Canvas Headless preview token's session, which reads drafts. */
  preview?: true
}

export interface Token { access: string, refresh?: string, name: string, roles: string[], scopes?: string[], clientId: string, issued: number, expires: number, preview?: true, client?: true }

export const ANONYMOUS: Session = { uid: 0, roles: ['anonymous'] }

/** A token in the shape of Simple OAuth's JWTs: three dot-separated parts, so a client that checks the shape is content. */
const mint = (): string => `${base64url(JSON.stringify({ typ: 'JWT', alg: 'RS256' }))}.${base64url(randomBytes(48))}.${base64url(randomBytes(32))}`

/**
 * The mock's users, roles, consumers and tokens. Tokens live with the instance: a test signs in, and its tokens go
 * when the instance does.
 */
export class Identity {
  private readonly tokens = new Map<string, Token>()
  private readonly refreshes = new Map<string, Token>()
  private readonly codes = new Map<string, { clientId: string, name: string, scopes?: string[], challenge?: string, method?: string, redirectUri: string, expires: number }>()
  private readonly cookies = new Map<string, { name: string, csrf: string, logout: string }>()

  constructor(private readonly dump: Dump, private readonly identities: Identities, private readonly users: () => Resource[], private readonly roleIds: () => Map<string, Resource>, private readonly now: () => number = () => Date.now(), private readonly host = 'localhost') {}

  /** A user of the dump by name. */
  userNamed(name: string): Resource | undefined {
    return this.users().find((user) => (user.attributes as { name?: string } | undefined)?.name === name)
  }

  /** Drops every token, code and cookie session, as the instance's `reset()` does. */
  reset(): void {
    this.tokens.clear()
    this.refreshes.clear()
    this.codes.clear()
    this.cookies.clear()
  }

  /**
   * The session of a user, or of a token for them. A user's token has the roles both the user and its scopes name. A
   * client's own token, from the client credentials grant, has its scopes' roles, but for an administrator's that the
   * consumer's user does not hold.
   */
  private sessionFor(user: Resource, scopes?: string[], clientId?: string, forClient?: boolean): Session {
    const roleIds = ((user.relationships?.roles?.data as Array<{ id: string }> | undefined) || []).map((identifier) => identifier.id)
    const byUuid = this.roleIds()
    const roles = roleIds.map((id) => (byUuid.get(id)?.attributes as { drupal_internal__id?: string } | undefined)?.drupal_internal__id).filter((role): role is string => !!role)
    const scoped = scopes?.length ? scopes.map((scope) => this.scopeRole(scope, clientId)).filter((role): role is string => !!role) : undefined
    const both = scoped?.filter((role) => roles.includes(role) || (forClient && !this.isAdminRole(role)))
    return { user, uid: Number((user.attributes as { drupal_internal__uid?: number }).drupal_internal__uid), roles: ['authenticated', ...(both || roles)], ...(scopes ? { scopes } : {}), ...(scoped && !forClient ? { limits: { held: ['authenticated', ...roles], scoped: ['authenticated', ...scoped] } } : {}) }
  }

  /** The role a scope gives, by the consumer holding the token; `tokenFor`'s tokens belong to no consumer, so any says. */
  private scopeRole(scope: string, clientId?: string): string | undefined {
    const holder = this.identities.consumers.find((consumer) => consumer.clientId === clientId)
    if (holder) return holder.scopes?.[scope]
    for (const consumer of this.identities.consumers) if (consumer.scopes?.[scope]) return consumer.scopes[scope]
    return undefined
  }

  /** The session a request's headers name, or the anonymous one; a bad token is an error to answer with 401. */
  session(headers: Record<string, string>): Session | { invalid: string } {
    const authorization = Object.entries(headers).find(([name]) => name.toLowerCase() === 'authorization')?.[1]
    if (authorization) {
      const [scheme, value] = authorization.split(/\s+/, 2)
      if (scheme?.toLowerCase() !== 'bearer' || !value) return { invalid: 'The JWT string must have two dots' }
      const token = this.tokens.get(value)
      if (!token) return { invalid: value.split('.').length === 3 ? 'The JWT string is invalid' : 'The JWT string must have two dots' }
      if (token.expires < this.now()) return { invalid: 'The access token has expired' }
      const user = this.userNamed(token.name)
      if (!user) return ANONYMOUS
      // A preview token holds its editor's own roles, with the preview's scope.
      return token.preview ? { ...this.sessionFor(user), ...(token.scopes ? { scopes: token.scopes } : {}), preview: true } : this.sessionFor(user, token.scopes, token.clientId, token.client)
    }
    return this.cookieSession(headers)
  }

  /** The open cookie session of a request, by its id. A browser may still hold the cookie of one that has ended. */
  private signedIn(headers: Record<string, string>): [string, { name: string, csrf: string, logout: string }] | undefined {
    const cookie = Object.entries(headers).find(([name]) => name.toLowerCase() === 'cookie')?.[1] || ''
    for (const [, id] of cookie.matchAll(/(?:^|;\s*)SESS[0-9a-f]+=([^;]+)/g)) {
      const open = this.cookies.get(id!)
      if (open) return [id!, open]
    }
    return undefined
  }

  /** The name of the session's cookie. Drupal has one for a site, whoever signs in, so a second sign-in takes the first one's place. */
  private get cookieName(): string {
    return `SESS${toHex(sha256(this.host)).slice(0, 32)}`
  }

  /** The session a request's cookie names, whatever token it also carries: a route that takes only cookies reads this. */
  cookieSession(headers: Record<string, string>): Session {
    const signedIn = this.signedIn(headers)?.[1]
    const user = signedIn && this.userNamed(signedIn.name)
    return user ? this.sessionFor(user) : ANONYMOUS
  }

  /** A Canvas Headless preview token for a user, as its preview assertion grant issues one: the `canvas_headless` scope, for 900 seconds. */
  issuePreview(name: string, seconds: number): Token {
    const token: Token = { access: mint(), name, roles: this.sessionFor(this.userNamed(name)!).roles, scopes: ['canvas_headless'], clientId: 'canvas_headless', issued: this.now(), expires: this.now() + seconds * 1000, preview: true }
    this.tokens.set(token.access, token)
    return token
  }

  /** A token for a user, past the grant: a test's shortcut. */
  tokenFor(name: string, scopes?: string[]): Token {
    if (!this.userNamed(name)) throw new Error(`No user named "${name}" in the ${this.dump.manifest.preset} preset.`)
    return this.issue({ clientId: 'mock', name, scopes, refresh: true })
  }

  private issue({ clientId, name, scopes, refresh, client }: { clientId: string, name: string, scopes?: string[] | undefined, refresh: boolean, client?: true }): Token {
    const user = this.userNamed(name)!
    const roles = this.sessionFor(user, scopes, clientId, client).roles
    const token: Token = { access: mint(), ...(refresh ? { refresh: mint() } : {}), name, roles, ...(scopes ? { scopes } : {}), ...(client ? { client } : {}), clientId, issued: this.now(), expires: this.now() + 300_000 }
    this.tokens.set(token.access, token)
    if (token.refresh) this.refreshes.set(token.refresh, token)
    return token
  }

  /** `POST /oauth/token`, as Simple OAuth answers it: a token document or league's error. */
  grant(form: URLSearchParams): { status: number, body: Record<string, unknown> } {
    const grantType = form.get('grant_type') || ''
    const clientId = form.get('client_id') || ''
    const consumer = this.identities.consumers.find((candidate) => candidate.clientId === clientId)
    const fail = (status: number, error: string, description: string, hint?: string) => ({ status, body: { error, error_description: description, ...(hint ? { hint } : {}) } })
    if (!consumer || (consumer.confidential && consumer.secret !== form.get('client_secret'))) return fail(401, 'invalid_client', 'Client authentication failed')
    if (!(consumer.grants as string[]).includes(grantType)) return fail(400, 'unsupported_grant_type', 'The authorization grant type is not supported by the authorization server.', 'Check that all required parameters have been provided')
    const scopes = (form.get('scope') || '').split(/\s+/).filter(Boolean)
    for (const scope of scopes) if (!consumer.scopes?.[scope]) return fail(400, 'invalid_scope', 'The requested scope is invalid, unknown, or malformed', `Check the \`${scope}\` scope`)
    const answer = (token: Token) => ({ status: 200, body: { token_type: 'Bearer', expires_in: 300, access_token: token.access, ...(token.refresh ? { refresh_token: token.refresh } : {}) } })
    // A refresh token or code whose user is gone. What Drupal answers is not recorded: Simple OAuth keeps the tokens.
    const noUser = () => fail(400, 'invalid_grant', 'The provided authorization grant (e.g., authorization code, resource owner credentials) or refresh token is invalid, expired, revoked, does not match the redirection URI used in the authorization request, or was issued to another client.')
    switch (grantType) {
      case 'client_credentials': {
        // Simple OAuth needs a scope, the request's or one of the consumer's.
        if (!scopes.length && !Object.keys(consumer.scopes || {}).length) return fail(400, 'invalid_request', 'The request is missing a required parameter, includes an invalid parameter value, includes a parameter more than once, or is otherwise malformed.', 'Check the `scope` parameter')
        // A consumer bound to no user has nobody to act as.
        const name = consumer.user
        if (!name || !this.userNamed(name)) return fail(401, 'invalid_client', 'Client authentication failed')
        return answer(this.issue({ clientId, name, scopes: scopes.length ? scopes : undefined, refresh: false, client: true }))
      }
      case 'password': {
        if (this.identities.passwordGrant === false) return fail(400, 'invalid_grant', 'The provided authorization grant (e.g., authorization code, resource owner credentials) or refresh token is invalid, expired, revoked, does not match the redirection URI used in the authorization request, or was issued to another client.', 'Grant type is not installed.')
        const account = this.identities.accounts.find((candidate) => candidate.name === form.get('username'))
        if (!account || account.password === undefined || account.password !== form.get('password')) return fail(400, 'invalid_grant', 'The user credentials were incorrect.')
        // An account can outlive its user: excluded from the build, or deleted.
        // Simple OAuth finds no user for the credentials, and League answers that as wrong credentials.
        if (!this.userNamed(account.name)) return fail(400, 'invalid_grant', 'The user credentials were incorrect.')
        return answer(this.issue({ clientId, name: account.name, scopes: scopes.length ? scopes : undefined, refresh: true }))
      }
      case 'refresh_token': {
        const held = this.refreshes.get(form.get('refresh_token') || '')
        if (!held || held.clientId !== clientId) return fail(400, 'invalid_grant', 'The refresh token is invalid.', 'Token is not linked to client')
        if (!this.userNamed(held.name)) return noUser()
        this.refreshes.delete(held.refresh!)
        this.tokens.delete(held.access)
        return answer(this.issue({ clientId, name: held.name, scopes: held.scopes, refresh: true }))
      }
      case 'authorization_code': {
        const code = this.codes.get(form.get('code') || '')
        if (!code || code.clientId !== clientId || code.expires < this.now()) return fail(400, 'invalid_grant', 'Authorization code has expired', 'Cannot decrypt the authorization code')
        if (code.redirectUri !== form.get('redirect_uri')) return fail(400, 'invalid_request', 'The request is missing a required parameter, includes an invalid parameter value, includes a parameter more than once, or is otherwise malformed.', 'Check the `redirect_uri` parameter')
        if (code.challenge) {
          const verifier = form.get('code_verifier') || ''
          const expected = code.method === 'S256' ? base64url(sha256(verifier)) : verifier
          if (expected !== code.challenge) return fail(400, 'invalid_grant', 'Authorization code has expired', 'Failed to verify `code_verifier`.')
        }
        if (!this.userNamed(code.name)) return noUser()
        this.codes.delete(form.get('code')!)
        return answer(this.issue({ clientId, name: code.name, scopes: code.scopes, refresh: true }))
      }
      default:
        return fail(400, 'unsupported_grant_type', 'The authorization grant type is not supported by the authorization server.', 'Check that all required parameters have been provided')
    }
  }

  /** `GET /oauth/authorize`: a redirect with a code for a signed-in cookie, else Drupal's 400 for a request it cannot grant. */
  authorize(query: Record<string, unknown>, session: Session): { status: number, location?: string } {
    const clientId = String(query.client_id || '')
    const consumer = this.identities.consumers.find((candidate) => candidate.clientId === clientId)
    const redirectUri = String(query.redirect_uri || '')
    if (!consumer || !consumer.grants.includes('authorization_code') || !redirectUri || query.response_type !== 'code') return { status: 400 }
    if (consumer.pkce && !query.code_challenge) return { status: 400 }
    // Only a URI the consumer registered, and only scopes it may ask for.
    if (!consumer.redirectUris?.includes(redirectUri)) return { status: 400 }
    const scopes = String(query.scope || '').split(/\s+/).filter(Boolean)
    if (scopes.some((scope) => !consumer.scopes?.[scope])) return { status: 400 }
    if (!session.user) return { status: 403 }
    const code = base64url(randomBytes(32))
    this.codes.set(code, { clientId, expires: this.now() + 300_000, name: String((session.user.attributes as { name?: string }).name), ...(scopes.length ? { scopes } : {}), ...(query.code_challenge ? { challenge: String(query.code_challenge), method: String(query.code_challenge_method || 'plain') } : {}), redirectUri })
    const url = new URL(redirectUri)
    url.searchParams.set('code', code)
    if (query.state) url.searchParams.set('state', String(query.state))
    return { status: 302, location: url.toString() }
  }

  /** `GET /oauth/userinfo`: the claims Simple OAuth writes for the signed-in user. */
  userinfo(session: Session, baseUrl: string, prefix: string): Record<string, unknown> | undefined {
    if (!session.user) return undefined
    const attributes = session.user.attributes as Record<string, unknown>
    return {
      sub: String(session.uid),
      name: attributes.display_name || attributes.name,
      preferred_username: attributes.name,
      ...(attributes.mail ? { email: attributes.mail, email_verified: true } : {}),
      profile: `${baseUrl}${prefix}/user/${session.uid}`,

      locale: attributes.preferred_langcode || attributes.langcode || 'en',
      zoneinfo: attributes.timezone || 'UTC',
      updated_at: Math.floor(new Date(String(attributes.changed || 0)).getTime() / 1000) || 0,
    }
  }

  /** `POST /user/login?_format=json`: a cookie session, as Drupal's user module gives one. */
  login(name: string, password: string): { status: number, body: Record<string, unknown>, cookie?: string } {
    const account = this.identities.accounts.find((candidate) => candidate.name === name)
    const user = account && this.userNamed(name)
    if (!account || !user || account.password === undefined || account.password !== password) return { status: 400, body: { message: 'Unrecognized username or password.' } }
    const id = base64url(randomBytes(24))
    const csrf = base64url(randomBytes(32))
    const logout = base64url(randomBytes(32))
    this.cookies.set(id, { name, csrf, logout })
    const attributes = user.attributes as Record<string, unknown>
    // Drupal names every role to an account that may read them, and none to one that may not. A dump that recorded
    // neither names the one that every account has.
    const recorded = this.dump.accounts?.[user.id]
    const access = recorded?.[this.dump.manifest.defaultLanguage]?.['user--user']
    const rolesHidden = [...(access?.hidden || []), ...(access?.withheld?.[user.id] || [])].includes('roles')
    return { status: 200, body: { current_user: { uid: String(attributes.drupal_internal__uid), ...(rolesHidden ? {} : { roles: recorded ? this.sessionFor(user).roles : ['authenticated'] }), name }, csrf_token: csrf, logout_token: logout }, cookie: `${this.cookieName}=${id}; path=/; HttpOnly; SameSite=Lax` }
  }

  /** Why a cookie session's write is refused: Drupal asks it for its token. A bearer token and a visitor are not asked. */
  csrfRefusal(headers: Record<string, string>): string | undefined {
    const header = (wanted: string) => Object.entries(headers).find(([name]) => name.toLowerCase() === wanted)?.[1]
    if (header('authorization')) return undefined
    const signedIn = this.signedIn(headers)?.[1]
    if (!signedIn) return undefined
    const given = header('x-csrf-token')
    if (!given) return 'X-CSRF-Token request header is missing'
    return given === signedIn.csrf ? undefined : 'X-CSRF-Token request header is invalid'
  }

  /** The CSRF token of a cookie session, or a fresh one for none, as `GET /session/token` gives it. */
  csrf(headers: Record<string, string>): string {
    return this.signedIn(headers)?.[1].csrf || base64url(randomBytes(32))
  }

  /** Why `POST /user/logout?_format=json` is refused: Drupal asks for the `logout_token` its login gave, and has none for a visitor. */
  logoutRefusal(headers: Record<string, string>, token: unknown): string | undefined {
    if (token === undefined) return "'token' URL query argument is missing."
    return token === this.signedIn(headers)?.[1].logout ? undefined : "'token' URL query argument is invalid."
  }

  /** `/user/logout`: the cookie session ends, and the browser is told to drop its cookie. */
  logout(headers: Record<string, string>): string | undefined {
    const session = this.signedIn(headers)
    if (!session) return undefined
    this.cookies.delete(session[0])
    return `${this.cookieName}=deleted; expires=Thu, 01 Jan 1970 00:00:01 GMT; Max-Age=0; path=/; HttpOnly; SameSite=Lax`
  }

  /** The permissions a session holds, from its roles as the dump holds them; an administrator role holds every one. */
  permissions(session: Session): { admin: boolean, has: (permission: string) => boolean } {
    const own = this.permissionsOf(session.roles)
    if (!session.limits) return own
    // Simple OAuth limits a user's token to what both the user and its scopes are allowed, and never the first user's.
    const admin = own.admin || session.uid === 1
    const held = this.permissionsOf(session.limits.held)
    const scoped = this.permissionsOf(session.limits.scoped)
    return { admin, has: (permission) => admin || (scoped.granted.has(permission) && held.has(permission)) }
  }

  private roleNamed(name: string): Resource | undefined {
    return [...this.roleIds().values()].find((role) => (role.attributes as { drupal_internal__id?: string }).drupal_internal__id === name)
  }

  private isAdminRole(name: string): boolean {
    return !!(this.roleNamed(name)?.attributes as { is_admin?: boolean } | undefined)?.is_admin
  }

  private permissionsOf(names: string[]): { admin: boolean, granted: Set<string>, has: (permission: string) => boolean } {
    const admin = names.some((name) => this.isAdminRole(name))
    const granted = new Set(names.flatMap((name) => (this.roleNamed(name)?.attributes as { permissions?: string[] } | undefined)?.permissions || []))
    return { admin, granted, has: (permission) => admin || granted.has(permission) }
  }

  /** A new uuid, for a created resource. */
  uuid(): string {
    return randomUUID()
  }
}
