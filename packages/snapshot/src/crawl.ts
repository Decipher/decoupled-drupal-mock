/**
 * One whole build: a recording of the site, with the authoring steps a preset needs in their places. The recording is
 * `record/`, which only reads. What signs accounts in or writes to the site is `authoring/`, and is joined to it here.
 */

import type { Manifest } from 'decoupled-drupal-mock'
import { readAccounts } from './authoring/account-access.ts'
import { previewAs } from './authoring/canvas-preview.ts'
import { writeIdentities } from './authoring/identities.ts'
import { logLeftBehind } from './authoring/left-behind.ts'
import type { AuthoringOptions } from './authoring/options.ts'
import { checkAccounts, createSessions, passwordOf } from './authoring/sessions.ts'
import { runScripts } from './authoring/write-scripts.ts'
import { createContext } from './record/context.ts'
import type { ClientSetup, RecordOptions } from './record/context.ts'
import { recordSite } from './record/index.ts'
import { finish } from './record/manifest.ts'
import { unpublishedCopies } from './record/unpublished.ts'
import { SiteError } from './site/errors.ts'
import { withdrawManifest } from './write/snapshot.ts'

export { passwordGrantInstalled } from './authoring/identities.ts'

export type CrawlOptions = RecordOptions & AuthoringOptions

/**
 * Records a Drupal into a dump.
 *
 * @param options - What to record, where from, and what to do as which accounts.
 * @param setup - What a caller replaces of the client.
 * @returns The dump's manifest.
 */
export const crawl = async (options: CrawlOptions, setup: Omit<ClientSetup, 'mode'> = {}): Promise<Manifest> => {
  checkAccounts(options)
  // A preset whose rebuild stopped must not pass for a finished one. `record` leaves the earlier build whole instead.
  withdrawManifest(options)
  const { identities, accountAccess, canvasPreview } = options
  // Only `record` asks about hidden fields for now, so a preset's recordings stay as they are.
  const context = await createContext({ ...options, hiddenFields: false }, { ...setup, mode: 'authoring' })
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
  const unpublished = [...unpublishedCopies(context).keys()]
  if (unpublished.length) context.log(`Unpublished content was found of these types: ${unpublished.join(', ')}. A preset has no rules for who reads it, so the mock shows it to any account that signs in.`)
  const failures = await sessions.signOutAll()
  if (failures.length) throw new SiteError(failures.join(' '))
  const manifest = finish(context)
  // Last, so a build sends every other request as if this were not here.
  if (options.writes?.length) await logLeftBehind(context)
  return manifest
}
