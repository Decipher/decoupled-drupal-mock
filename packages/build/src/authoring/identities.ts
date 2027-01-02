/**
 * The accounts and consumers the mock signs in, as the dump holds them. It asks the site whether it has the password
 * grant, which takes a sign-in to learn, and writes `identities.json`.
 */

import type { Identities } from 'decoupled-drupal-mock'
import type { RecordContext } from '../record/context.ts'
import { SiteError } from '../site/errors.ts'

/**
 * Whether a password grant's answer shows the grant installed. Only an answer that can come from the grant itself does:
 * anything else, such as a stale client secret or an error page, says nothing about it and stops the build.
 *
 * @param status - The answer's status.
 * @param text - The answer's body.
 * @param listed - Whether the client that asked lists the grant. Simple OAuth checks the grant before the client, so a
 *   client refused for not listing it shows the grant installed.
 * @returns Whether the grant is installed.
 * @throws {SiteError} When the answer says neither.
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
  throw new SiteError(`The password grant probe got ${status}: ${text.slice(0, 200)}`)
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
export const writeIdentities = async (context: RecordContext, identities: Identities | undefined): Promise<void> => {
  if (!identities) return
  const passwordGrant = await probePasswordGrant(context, identities)
  context.snapshot.write('identities.json', { ...identities, ...(passwordGrant === undefined ? {} : { passwordGrant }) })
}
