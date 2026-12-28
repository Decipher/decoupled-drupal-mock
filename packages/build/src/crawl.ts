import type { Access, Dump, Identities, Manifest, Recorded } from 'decoupled-drupal-mock'
import { DUMP_FORMAT } from 'decoupled-drupal-mock'
import type { Answer, RecordedWrite, Step, WriteScript } from 'decoupled-drupal-mock/recorded-writes'
import { KEPT_HEADERS, resolve } from 'decoupled-drupal-mock/recorded-writes'
import { accessOf } from './record/access.ts'
import { apart, CACHED } from './record/cache.ts'
import type { CanvasPreview } from './record/canvas.ts'
import { createContext } from './record/context.ts'
import type { RecordContext, RecordOptions } from './record/context.ts'
import { scrub } from './record/exclude.ts'
import { recordSite } from './record/index.ts'
import { askedAs, isSessionToken, resourceIds, withoutToken } from './record/requests.ts'
import { keyOf } from './record/routes.ts'
import type { SiteClient } from './site/client.ts'

export interface CrawlOptions extends RecordOptions {
  /** The accounts and consumers the mock signs in, written to the dump. The CLI creates them in the Drupal first. */
  identities?: NonNullable<Dump['identities']>
  /**
   * The accounts of `identities` to read the site as, by name. The build signs each one in with its password and keeps
   * what it may read, which anyone with the dump can read. An account not named here reads everything.
   */
  accountAccess?: string[]
  /** Write and sign-in scripts, run against the Drupal as their accounts and recorded for the engine's replay. */
  writes?: WriteScript[]
  /**
   * The account Canvas Headless previews as, one of `identities` with a password. The build signs it in, redeems a
   * preview assertion for a token, and records what the content API answers that token: the drafts an editor sees.
   */
  canvasPreview?: { account: string }
}

/** The password of an account of the identities, where it has one. */
const passwordOf = (identities: Identities | undefined, name: string): string | undefined => identities?.accounts.find((account) => account.name === name)?.password

/**
 * Checks that every account the options read the site as can sign in. Known before the crawl, which takes minutes.
 *
 * @param options - The build's options.
 * @throws {Error} When one has no password, or there is no administrator's reading to hold it against.
 */
const checkAccounts = ({ oracle, identities, accountAccess, auth }: CrawlOptions): void => {
  for (const [as] of (oracle || []).map(askedAs)) {
    if (as && passwordOf(identities, as) === undefined) throw new Error(`The oracle asks as ${as}, which has no password in identities.`)
  }
  for (const name of accountAccess || []) {
    if (!auth) throw new Error(`accountAccess names ${name}, and a build without auth has no administrator's reading to hold an account's against.`)
    if (passwordOf(identities, name) === undefined) throw new Error(`accountAccess names ${name}, which has no password in identities.`)
  }
}

/** An account signed in: its session's cookie, and how to sign it out, which gives the failure when Drupal refuses. */
interface Session {
  cookie: string
  signOut: () => Promise<string | undefined>
}

interface Sessions {
  /** Signs an account in with its password, as a browser does. */
  signIn: (name: string, password: string) => Promise<Session>
  /** Signs out every session, each even when another fails, and gives the failures. */
  signOutAll: () => Promise<string[]>
}

/** Keeps the sessions a build opens on a site. */
const createSessions = (client: SiteClient): Sessions => {
  /** How to sign out each session the build has open. Each gives its failure. */
  const open = new Set<Session['signOut']>()

  const signIn: Sessions['signIn'] = async (name, password) => {
    const login = await client.request('/user/login?_format=json', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, pass: password }) })
    const cookie = (login.headers.get('set-cookie') || '').split(';')[0]!
    if (login.status !== 200 || !cookie) throw new Error(`${name} could not sign in: /user/login answered ${login.status}.`)
    // Drupal's logout takes the token login gives for it. The session's CSRF token is refused, and the session stays open.
    const logoutToken = (await login.json().catch(() => undefined) as { logout_token?: string } | undefined)?.logout_token
    if (!logoutToken) throw new Error(`/user/login gave ${name} no logout_token to sign out with, so its session stays open on the site.`)
    const signOut = async (): Promise<string | undefined> => {
      open.delete(signOut)
      try {
        const { status } = await client.request(`/user/logout?_format=json&token=${encodeURIComponent(logoutToken)}`, { method: 'POST', headers: { cookie }, redirect: 'manual' })
        return status >= 400 ? `/user/logout answered ${status} to ${name}: the session would stay open.` : undefined
      } catch (err) {
        return `/user/logout failed for ${name}: ${(err as Error).message}`
      }
    }
    open.add(signOut)
    return { cookie, signOut }
  }

  const signOutAll: Sessions['signOutAll'] = async () => {
    const failures: string[] = []
    for (const signOut of [...open]) {
      const failure = await signOut()
      if (failure) failures.push(failure)
    }
    return failures
  }

  return { signIn, signOutAll }
}

/** Records each route that answers an account apart from a visitor, and gives how many did. */
const readRoutes = async ({ client, recorded, asked, exclusion, cache }: RecordContext, name: string, id: string, cookie: string): Promise<number> => {
  let own = 0
  for (const path of asked) {
    const key = keyOf(path)
    const visitor = recorded[key]
    const answer = apart(scrub(withoutToken(await client.get(path, { cookie }, CACHED)), exclusion), cache)
    if (answer.status === 401 && visitor?.status !== 401) throw new Error(`GET ${path} answered 401 to ${name}: its session ended before the build was done with it.`)
    // A view's display that refuses is not recorded, for an account as for a visitor.
    if (visitor ? visitor.status !== 403 && visitor.status === answer.status && JSON.stringify(visitor.body) === JSON.stringify(answer.body) : answer.status !== 200) continue
    recorded[`${key}#${id}`] = answer
    own++
  }
  return own
}

/**
 * Reads the site again as each account, and writes what each may read.
 *
 * @param context - The recording, once everything the administrator and a visitor read is known.
 * @param names - The accounts, by name.
 * @param identities - The accounts' passwords.
 * @param sessions - Where each is signed in.
 */
const readAccounts = async (context: RecordContext, names: string[], identities: Identities | undefined, sessions: Sessions): Promise<void> => {
  const { options, languages, log } = context
  const accounts: NonNullable<Dump['accounts']> = {}
  for (const name of names) {
    const user = languages[options.defaultLanguage]?.resources['user--user']?.find((candidate) => (candidate.attributes as { name?: string } | undefined)?.name === name)
    if (!user) throw new Error(`accountAccess names ${name}, which is no user in the dump.`)
    const { cookie, signOut } = await sessions.signIn(name, passwordOf(identities, name)!)
    const access: Record<string, Record<string, Access>> = {}
    for (const [langcode, reading] of Object.entries(languages)) access[langcode] = await accessOf(context, reading, { cookie })
    accounts[user.id] = access
    const own = await readRoutes(context, name, user.id, cookie)
    log(`${name}: ${Object.values(access).reduce((n, types) => n + Object.keys(types).length, 0)} types with limited access, ${own} routes answered apart from a visitor`)
    const failure = await signOut()
    if (failure) throw new Error(failure)
  }
  if (Object.keys(accounts).length) context.snapshot.write('accounts.json.gz', accounts)
}

/** Mints a preview assertion for the front page as a signed-in account, and redeems it for a token. */
const redeem = async (client: SiteClient, account: string, cookie: string): Promise<{ token: string, claims: Recorded }> => {
  const csrf = await (await client.request('/session/token', { headers: { cookie } })).text()
  const minted = await client.request('/canvas-headless/assertion?path=%2F', { method: 'POST', headers: { cookie, 'x-csrf-token': csrf, accept: 'application/json' } })
  if (minted.status !== 200) throw new Error(`/canvas-headless/assertion answered ${minted.status} to ${account}: does the account have "access canvas headless preview"?`)
  const assertion = (await minted.json() as { assertion: string }).assertion
  const [header, claims] = assertion.split('.').slice(0, 2).map((part) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as Record<string, unknown>)
  // Where the standalone renewal sends the editor: the frontend's draft route, which the site's settings name.
  const renewed = await client.request('/canvas-headless/renew?path=%2F', { headers: { cookie }, redirect: 'manual' })
  const draftUrl = (renewed.headers.get('location') || '').split('?')[0]
  if (renewed.status !== 302 || !draftUrl) throw new Error(`/canvas-headless/renew answered ${renewed.status}: is a frontend set in canvas_headless.settings?`)
  const form = new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion, client_id: 'canvas_headless' })
  const redeemed = await client.request('/oauth/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body: form })
  const answer = await redeemed.json() as { access_token?: string, error_description?: string }
  if (!answer.access_token) throw new Error(`The preview assertion could not be redeemed: ${answer.error_description || redeemed.status}.`)
  return { token: answer.access_token, claims: { status: 200, headers: { 'content-type': 'application/json' }, body: { header, claims, draftUrl } } }
}

/**
 * Previews as an account. Each token is got as the Canvas editor and a frontend's server get one: the account signs in
 * with its password, mints a preview assertion for the front page and redeems it. The assertion's decoded claims are
 * given back to be recorded, so the engine mints its own with the same issuer, audience and renewal URL. Nothing signed
 * is kept.
 *
 * @param context - The recording.
 * @param account - The account, by name.
 * @param identities - The accounts' passwords.
 * @param sessions - Where it is signed in.
 */
const previewAs = ({ client, log }: Pick<RecordContext, 'client' | 'log'>, account: string, identities: Identities | undefined, sessions: Sessions): CanvasPreview => ({
  account,
  signIn: async () => {
    const password = passwordOf(identities, account)
    if (password === undefined) throw new Error(`canvasPreview names ${account}, which has no password in identities.`)
    const { cookie, signOut } = await sessions.signIn(account, password)
    try {
      // Signing out revokes the preview token, so the session stays open until the crawl is done with it.
      return await redeem(client, account, cookie)
    } catch (err) {
      // A session that gave no token is closed at once. Where that fails too, the log says so beside the failure thrown.
      const failure = await signOut()
      if (failure) log(failure)
      throw err
    }
  },
})

/** The token a script's step is sent with: none for `anonymous`, and one from the consumer that acts as any other account. */
const tokenFor = async (client: SiteClient, identities: Identities | undefined, name: string): Promise<string | undefined> => {
  if (name === 'anonymous') return undefined
  const consumer = identities?.consumers.find((candidate) => candidate.user === name && candidate.grants.includes('client_credentials'))
  if (!consumer) throw new Error(`No consumer with the client credentials grant acts as "${name}".`)
  const scope = Object.keys(consumer.scopes || {})[0]
  const response = await client.request('/oauth/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'client_credentials', client_id: consumer.clientId, ...(consumer.secret ? { client_secret: consumer.secret } : {}), ...(scope ? { scope } : {}) }) })
  const granted = await response.json() as { access_token?: string }
  if (!granted.access_token) throw new Error(`No token for "${name}".`)
  return granted.access_token
}

/** What a script left in the Drupal, deleted before the next one reads it. A refusal stops the build: the site would keep it. */
const clean = async ({ client, log, authorized }: RecordContext, created: string[]): Promise<void> => {
  for (const path of created) {
    const response = await client.request(path, { method: 'DELETE', headers: { ...authorized() } })
    log(`  cleaned up ${path}: ${response.status}`)
    if (response.status !== 204 && response.status !== 404) throw new Error(`DELETE ${path} answered ${response.status}: the script's content is still in the Drupal.`)
  }
}

/** Sends a step, once its placeholders are resolved, and gives the answer as it is recorded. */
const send = async (client: SiteClient, step: Step, token: string | undefined): Promise<Answer> => {
  const headers: Record<string, string> = { accept: 'application/vnd.api+json, application/json;q=0.9, */*;q=0.8' }
  const bearer = step.bearer ?? token
  if (bearer) headers.authorization = `Bearer ${bearer}`
  let body: string | undefined
  if (step.form) { headers['content-type'] = 'application/x-www-form-urlencoded'; body = new URLSearchParams(step.form).toString() }
  else if (step.json !== undefined) { headers['content-type'] = 'application/json'; body = JSON.stringify(step.json) }
  else if (step.body !== undefined) { headers['content-type'] = 'application/vnd.api+json'; body = JSON.stringify(step.body) }
  const response = await client.request(step.path, { method: step.method, headers, ...(body !== undefined ? { body } : {}), redirect: 'manual' })
  const text = await response.text()
  const type = response.headers.get('content-type') || ''
  return { status: response.status, headers: Object.fromEntries(KEPT_HEADERS.map((name) => [name, response.headers.get(name)]).filter(([, value]) => value).map(([name, value]) => [name, name === 'content-type' ? String(value).split(';')[0]!.trim() : String(value)])), body: type.includes('json') && text ? JSON.parse(text) : text }
}

/** Runs one script, and deletes what it created however it ends. */
const runScript = async (context: RecordContext, script: WriteScript, identities: Identities | undefined): Promise<Answer[]> => {
  const { client, pathOf } = context
  const answers: Answer[] = []
  const tokens = new Map<string, string | undefined>()
  const created: string[] = []
  try {
    for (const step of script.steps) {
      const as = step.as || script.as
      if (!tokens.has(as)) tokens.set(as, await tokenFor(client, identities, as))
      const answer = await send(client, resolve(step, answers, resourceIds(context)), tokens.get(as))
      answers.push(answer)
      if (answer.status === 201 && answer.headers.location) created.push(pathOf(answer.headers.location).split('?')[0]!)
    }
  } finally {
    await clean(context, created)
  }
  return answers
}

/**
 * Runs the write scripts in order and records their answers.
 *
 * @param context - The recording, once every language is read.
 * @param scripts - The scripts.
 * @param identities - The consumers the scripts' accounts get their tokens from.
 */
const runScripts = async (context: RecordContext, scripts: WriteScript[] | undefined, identities: Identities | undefined): Promise<void> => {
  if (!scripts?.length) return
  const recorded: RecordedWrite[] = []
  for (const script of scripts) {
    const answers = await runScript(context, script, identities)
    // The script's later steps have read the real token already.
    recorded.push({ ...script, answers: answers.map((answer, index) => (isSessionToken(script.steps[index]?.path || '') ? { ...answer, body: '<token>' } : answer)) })
    context.log(`script "${script.name}": ${answers.map((answer) => answer.status).join(' ')}`)
  }
  context.snapshot.recordOracle('writes.json.gz', recorded)
}

/**
 * Whether a password grant's answer shows the grant installed. Only an answer that can come from the grant itself does:
 * anything else, such as a stale client secret or an error page, says nothing about it and stops the build.
 *
 * @param status - The answer's status.
 * @param text - The answer's body.
 * @param listed - Whether the client that asked lists the grant. Simple OAuth checks the grant before the client, so a
 *   client refused for not listing it shows the grant installed.
 * @returns Whether the grant is installed.
 * @throws {Error} When the answer says neither.
 */
export const passwordGrantInstalled = (status: number, text: string, listed = true): boolean => {
  let answer: { hint?: string, error?: string } | undefined
  try {
    answer = JSON.parse(text) as typeof answer
  } catch {
    // Named below.
  }
  if (answer?.hint === 'Grant type is not installed.' || answer?.error === 'unsupported_grant_type') return false
  if ((status >= 200 && status < 300) || answer?.error === 'invalid_grant') return true
  if (!listed && answer?.error === 'invalid_client') return true
  throw new Error(`The password grant probe got ${status}: ${text.slice(0, 200)}`)
}

/**
 * Asks the site whether the password grant is installed.
 *
 * Simple OAuth 6 ships the password grant as its own module: a grant the Drupal refuses as not installed is recorded as such.
 * It checks the grant before the client, so a client that does not list the grant can still ask whether it is there.
 *
 * @param context - The recording.
 * @param identities - The clients to ask with, and the account to ask as.
 * @returns Whether it is, or what the identities say of it when there is no client to ask with.
 */
const probePasswordGrant = async ({ client, log }: RecordContext, identities: Identities): Promise<boolean | undefined> => {
  const listing = identities.consumers.find((candidate) => candidate.grants.includes('password'))
  const consumer = listing || identities.consumers[0]
  const account = identities.accounts.find((candidate) => candidate.password !== undefined)
  // With no client to ask, the build says nothing about the grant it did not check.
  if (!consumer) return identities.passwordGrant
  const response = await client.request('/oauth/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'password', client_id: consumer.clientId, ...(consumer.secret ? { client_secret: consumer.secret } : {}), username: account?.name || 'decoupled-drupal-mock', password: account?.password || 'decoupled-drupal-mock' }) })
  const passwordGrant = passwordGrantInstalled(response.status, await response.text(), !!listing)
  log(`the password grant is ${passwordGrant ? 'installed' : 'not installed'}`)
  return passwordGrant
}

/** Writes the identities the mock signs in, with whether the site has the password grant. */
const writeIdentities = async (context: RecordContext, identities: Identities | undefined): Promise<void> => {
  if (!identities) return
  const passwordGrant = await probePasswordGrant(context, identities)
  context.snapshot.write('identities.json', { ...identities, ...(passwordGrant === undefined ? {} : { passwordGrant }) })
}

/** The manifest of a finished build, which names every file it wrote. */
const manifestOf = ({ options, origin, cache, snapshot }: RecordContext): Manifest => ({
  preset: options.preset,
  format: DUMP_FORMAT,
  drupal: options.drupal,
  built: new Date().toISOString(),
  origin,
  languages: options.languages,
  defaultLanguage: options.defaultLanguage,
  ...(options.negotiation ? { negotiation: options.negotiation } : {}),
  files: snapshot.files,
  ...(cache ? { cache } : {}),
  ...(Object.keys(snapshot.oracleFiles).length ? { oracle: snapshot.oracleFiles } : {}),
})

/**
 * Records a Drupal into a dump.
 *
 * @param options - What to record, where from, and what to do as which accounts.
 * @returns The dump's manifest.
 */
export const crawl = async (options: CrawlOptions): Promise<Manifest> => {
  checkAccounts(options)
  const { identities, accountAccess, canvasPreview } = options
  const context = await createContext(options)
  const sessions = createSessions(context.client)
  // Every session the crawl opens is signed out however it ends, as an open one keeps its token.
  try {
    await recordSite(context, {
      canvasPreview: canvasPreview && previewAs(context, canvasPreview.account, identities, sessions),
      readAccounts: accountAccess && (() => readAccounts(context, accountAccess, identities, sessions)),
      cookieFor: async (name) => (await sessions.signIn(name, passwordOf(identities, name)!)).cookie,
    })
    await runScripts(context, options.writes, identities)
    await writeIdentities(context, identities)
  } catch (err) {
    for (const failure of await sessions.signOutAll()) context.log(failure)
    throw err
  }
  const failures = await sessions.signOutAll()
  if (failures.length) throw new Error(failures.join(' '))
  const manifest = manifestOf(context)
  context.snapshot.finish(manifest)
  return manifest
}
