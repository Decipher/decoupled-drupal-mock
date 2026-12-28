/**
 * One whole build: a recording of the site, with the authoring steps a preset needs in their places. The recording is
 * `record/`, which only reads. What signs accounts in or writes to the site is `authoring/`, and is joined to it here.
 */

import type { Manifest } from 'decoupled-drupal-mock'
import { DUMP_FORMAT } from 'decoupled-drupal-mock'
import { readAccounts } from './authoring/account-access.ts'
import { previewAs } from './authoring/canvas-preview.ts'
import { writeIdentities } from './authoring/identities.ts'
import type { AuthoringOptions } from './authoring/options.ts'
import { checkAccounts, createSessions, passwordOf } from './authoring/sessions.ts'
import { runScripts } from './authoring/write-scripts.ts'
import { createContext } from './record/context.ts'
import type { RecordContext, RecordOptions } from './record/context.ts'
import { recordSite } from './record/index.ts'

export { passwordGrantInstalled } from './authoring/identities.ts'

export type CrawlOptions = RecordOptions & AuthoringOptions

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
  const context = await createContext(options, { mode: 'authoring' })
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
