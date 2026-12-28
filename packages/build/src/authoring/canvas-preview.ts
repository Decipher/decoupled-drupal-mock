/**
 * The token Canvas Headless's drafts are read with. It signs the preview account in and redeems an assertion, and leaves
 * the session open, as signing out revokes the token. It records nothing: the claims go back to who asked.
 */

import type { Identities, Recorded } from 'decoupled-drupal-mock'
import { ConfigError } from '../exit.ts'
import type { CanvasPreview } from '../record/canvas.ts'
import type { RecordContext } from '../record/context.ts'
import type { SiteClient } from '../site/client.ts'
import { SiteError } from '../site/errors.ts'
import { passwordOf } from './sessions.ts'
import type { Sessions } from './sessions.ts'

/** Mints a preview assertion for the front page as a signed-in account, and redeems it for a token. */
const redeem = async (client: SiteClient, account: string, cookie: string): Promise<{ token: string, claims: Recorded }> => {
  const csrf = await (await client.request('/session/token', { headers: { cookie } })).text()
  const minted = await client.request('/canvas-headless/assertion?path=%2F', { method: 'POST', headers: { cookie, 'x-csrf-token': csrf, accept: 'application/json' } })
  if (minted.status !== 200) throw new SiteError(`/canvas-headless/assertion answered ${minted.status} to ${account}: does the account have "access canvas headless preview"?`)
  const assertion = (await minted.json() as { assertion: string }).assertion
  const [header, claims] = assertion.split('.').slice(0, 2).map((part) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as Record<string, unknown>)
  // Where the standalone renewal sends the editor: the frontend's draft route, which the site's settings name.
  const renewed = await client.request('/canvas-headless/renew?path=%2F', { headers: { cookie }, redirect: 'manual' })
  const draftUrl = (renewed.headers.get('location') || '').split('?')[0]
  if (renewed.status !== 302 || !draftUrl) throw new SiteError(`/canvas-headless/renew answered ${renewed.status}: is a frontend set in canvas_headless.settings?`)
  const form = new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion, client_id: 'canvas_headless' })
  const redeemed = await client.request('/oauth/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body: form })
  const answer = await redeemed.json() as { access_token?: string, error_description?: string }
  if (!answer.access_token) throw new SiteError(`The preview assertion could not be redeemed: ${answer.error_description || redeemed.status}.`)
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
export const previewAs = ({ client, log }: Pick<RecordContext, 'client' | 'log'>, account: string, identities: Identities | undefined, sessions: Sessions): CanvasPreview => ({
  account,
  signIn: async () => {
    const password = passwordOf(identities, account)
    if (password === undefined) throw new ConfigError(`canvasPreview names ${account}, which has no password in identities.`)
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
