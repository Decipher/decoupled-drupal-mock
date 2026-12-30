/**
 * The order a site is recorded in. Each part is a module here, and none of them writes to the site or imports what does.
 * The steps that need an account signed in are given as hooks. Without them each request is a GET, after the one for the
 * build's own token.
 */

import type { SiteAnswer } from '../site/client.ts'
import { openCanvas, recordCanvas } from './canvas.ts'
import type { CanvasPreview, CanvasSite } from './canvas.ts'
import { askWaiting, recordCollections, writeLearned } from './collections.ts'
import type { LanguageReading, RecordContext } from './context.ts'
import { recordFiles } from './files.ts'
import { linksOf, notAType, readIndexes } from './indexes.ts'
import { limitNotes } from './limits.ts'
import { leaveOutRoutes, pastLines } from './past-limits.ts'
import { keepUnchanged, learnValues } from './phantom-values.ts'
import { counted } from './progress.ts'
import { filesOf, publicPathOf, recordPublicFiles } from './public-files.ts'
import { logRequests, recordRequests } from './requests.ts'
import { record, recordMenus, recordRouter, recordViews } from './routes.ts'
import { recordDraftLookups, recordRefusals } from './unpublished.ts'

/** The steps of a build that sign an account in, which the recording runs at their place in its order. */
export interface RecordHooks {
  /** Previews Canvas's drafts, asked for once the site is known to run Canvas Headless. */
  canvasPreview?: CanvasPreview | undefined
  /** Reads the site again as each account, once everything the administrator and a visitor read is known. */
  readAccounts?: (() => Promise<void>) | undefined
  /** Signs in an account an oracle line names, and gives its session's cookie. Called once for each account. */
  cookieFor?: ((name: string) => Promise<string>) | undefined
}

/** Starts a language from its index, which is written as the site answered it. */
const openLanguage = (context: RecordContext, langcode: string, prefix: string, index: SiteAnswer): LanguageReading => {
  const lang = prefix ? `/${prefix}` : ''
  context.log(`${langcode}: the index`)
  const { types: links, others } = linksOf(index, langcode, lang, context.pathOf)
  for (const name of others) context.log(notAType(name))
  context.snapshot.write(`index/${langcode}.json`, index.body)
  const reading: LanguageReading = { langcode, lang, links, resources: {}, listed: {}, limited: {}, tails: {}, phantom: {}, copies: {}, places: {}, access: {}, filters: {}, hidden: { types: {}, requests: {} }, lostLinks: {}, gaps: { types: {}, unplaced: [], requests: 0 } }
  context.languages[langcode] = reading
  context.skips.leaveOut(Object.keys(links).filter((type) => context.sanitizer?.leavesOut(type)))
  return reading
}

/**
 * Records a site into the context's snapshot, all but its manifest.
 *
 * @param context - The recording, as `createContext` starts it.
 * @param hooks - The steps that sign an account in, for a build that has them.
 */
export const recordSite = async (context: RecordContext, hooks: RecordHooks = {}): Promise<void> => {
  const { options } = context
  // Every language's index before anything else.
  const indexes = await readIndexes(context.client, options.languages)
  let canvas: CanvasSite | undefined
  const readTypes = async ([langcode, prefix]: [string, string]): Promise<LanguageReading> => {
    const reading = openLanguage(context, langcode, prefix, indexes[langcode]!)
    await recordCollections(context, reading)
    return reading
  }
  const readRoutes = async (reading: LanguageReading): Promise<void> => {
    // The default language also answers unprefixed, with the same index.
    if (reading.langcode === options.defaultLanguage && reading.lang) await record(context, '/jsonapi')
    // With the token first. A preset has no rules, so it is not asked for what only they need.
    if (context.sanitizer) await recordDraftLookups(context, reading)
    const paths = await recordRouter(context, reading, context.sanitizer?.hidesPath)
    // Canvas Headless resolves a path itself, so its content API is recorded for every path the router was asked.
    canvas ??= await openCanvas(context, hooks.canvasPreview)
    await recordCanvas(context, canvas, paths, reading.resources, hooks.canvasPreview)
    await recordMenus(context, reading)
    await recordViews(context, reading)
    await record(context, `${reading.lang}/jsonapi/decoupled/settings`)
  }
  const languages = Object.entries(options.languages)
  if (context.sanitizer) {
    // What is dropped is known once each type is read in every language, and no route is asked for on its account. The
    // accounts are read last, as they are kept for what refers to them.
    const readings: LanguageReading[] = []
    for (const language of languages) readings.push(await readTypes(language))
    // By every file that was read, as one that is dropped can still be named by a text.
    context.publicPath = publicPathOf(filesOf(context), options)
    await context.sanitizer.judge(context)
    await askWaiting(context)
    for (const reading of readings) writeLearned(context, reading)
    for (const reading of readings) await readRoutes(reading)
    await recordRefusals(context)
  } else {
    for (const language of languages) {
      const reading = await readTypes(language)
      writeLearned(context, reading)
      await readRoutes(reading)
    }
  }
  for (const path of counted(context.progress, 'routes', options.routes || [])) await record(context, path)
  await hooks.readAccounts?.()
  await recordRequests(context, hooks.cookieFor)
  leaveOutRoutes(context)
  // After the requests, as one that is refused records its path among the routes.
  context.snapshot.write('recorded/routes.json.gz', context.recorded)
  // Before the files are fetched, and the last thing done to what was read before it is written.
  const learned = context.readOnly ? learnValues(context) : undefined
  const cleaned = context.sanitizer?.finish(context)
  if (learned) keepUnchanged(context, learned)
  context.findings = cleaned?.findings
  logRequests(context)
  for (const line of [...pastLines(context), ...limitNotes(context)]) context.log(line)
  if (!context.readOnly) return recordFiles(context)
  if (!context.sanitizer) context.publicPath = publicPathOf(filesOf(context), options)
  context.files = await recordPublicFiles(context, cleaned)
}
