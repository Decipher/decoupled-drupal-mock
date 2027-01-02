/**
 * The accounts a build signs in, and their sessions. It owns `/user/login` and `/user/logout`, and knows every session
 * still open, so a build signs each one out however it ends. It records nothing.
 */

import type { Identities } from 'decoupled-drupal-mock'
import { ConfigError } from '../exit.ts'
import { askedAs } from '../record/requests.ts'
import type { RecordOptions } from '../record/context.ts'
import type { SiteClient } from '../site/client.ts'
import { SiteError } from '../site/errors.ts'
import { stopOnFlood } from './flood.ts'
import type { AuthoringOptions } from './options.ts'

/** The password of an account of the identities, where it has one. */
export const passwordOf = (identities: Identities | undefined, name: string): string | undefined => identities?.accounts.find((account) => account.name === name)?.password

/**
 * Checks that every account the options read the site as can sign in. Known before anything is asked of the site or created on it.
 *
 * @param options - The build's options.
 * @throws {ConfigError} When one has no password, or there is no administrator's reading to hold it against.
 */
export const checkAccounts = ({ oracle, identities, accountAccess, canvasPreview, auth }: Pick<RecordOptions, 'oracle' | 'auth'> & AuthoringOptions): void => {
  for (const [as] of (oracle || []).map(askedAs)) {
    if (as && passwordOf(identities, as) === undefined) throw new ConfigError(`The requests file asks as ${as}, which has no password in identities.`)
  }
  for (const name of accountAccess || []) {
    if (!auth) throw new ConfigError(`accountAccess names ${name}, and a recording without \`access\` has no administrator's reading to hold an account's against.`)
    if (passwordOf(identities, name) === undefined) throw new ConfigError(`accountAccess names ${name}, which has no password in identities.`)
  }
  if (canvasPreview && passwordOf(identities, canvasPreview.account) === undefined) throw new ConfigError(`canvasPreview names ${canvasPreview.account}, which has no password in identities.`)
}

/** An account signed in: its session's cookie, and how to sign it out, which gives the failure when Drupal refuses. */
export interface Session {
  cookie: string
  signOut: () => Promise<string | undefined>
}

export interface Sessions {
  /** Signs an account in with its password, as a browser does. */
  signIn: (name: string, password: string) => Promise<Session>
  /** Signs out every session, each even when another fails, and gives the failures. */
  signOutAll: () => Promise<string[]>
}

/** Keeps the sessions a build opens on a site. */
export const createSessions = (client: SiteClient): Sessions => {
  /** How to sign out each session the build has open. Each gives its failure. */
  const open = new Set<Session['signOut']>()

  const signIn: Sessions['signIn'] = async (name, password) => {
    const login = await client.request('/user/login?_format=json', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, pass: password }) })
    const cookie = (login.headers.get('set-cookie') || '').split(';')[0]!
    if (login.status !== 200 || !cookie) {
      stopOnFlood(`the sign-in of ${name}`, login.status, await login.text())
      throw new SiteError(`${name} could not sign in: /user/login answered ${login.status}.`)
    }
    // Drupal's logout takes the token login gives for it. The session's CSRF token is refused, and the session stays open.
    const logoutToken = (await login.json().catch(() => undefined) as { logout_token?: string } | undefined)?.logout_token
    if (!logoutToken) throw new SiteError(`/user/login gave ${name} no logout_token to sign out with, so its session stays open on the site.`)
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
