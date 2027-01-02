/**
 * Every type a language's index links: its resources, what a visitor may read of them and how it filters. It writes the
 * resources, the access and the filters, and decides which types are left out.
 */

import type { Resource } from 'decoupled-drupal-mock'
import { SKIPPED } from '../site/client.ts'
import { TokenRefusedError } from '../site/errors.ts'
import { accessTo, unfilterable } from './access.ts'
import { apart, CACHED } from './cache.ts'
import type { LanguageReading, RecordContext } from './context.ts'
import { idOf, scrub } from './exclude.ts'
import { ASK_ALL } from './failing-probes.ts'
import { probeFilters } from './filters.ts'
import type { Answer } from './filters.ts'
import { filtersFile, matchingFields, probeHidden } from './hidden-fields.ts'
import { collect, getSteady, SINGLE, UNREADABLE } from './pages.ts'
import { record } from './routes.ts'
import { watchTail } from './tail.ts'

/** The resource types the crawl leaves out: they hold secrets or vary per install. */
const SKIP = new Set(['consumer--consumer', 'oauth2_scope--oauth2_scope', 'oauth2_token_type--oauth2_token_type', 'action--action'])
/** Whether the build leaves a type out: Simple OAuth's tokens, whatever their bundle, hold each token's identifier. */
const skipped = (type: string): boolean => SKIP.has(type) || type.startsWith('oauth2_token--')

/** Learns what a visitor may read of a type, and places among its resources the ones no user reads. */
const readVisitor = async (context: RecordContext, reading: LanguageReading, type: string, href: string, full: Resource[]): Promise<void> => {
  const { options, hasToken, log } = context
  const { access } = reading
  if (!hasToken) {
    // A build without a token read the type as a visitor, so its filter guard is learned from that read.
    if (full.length && await unfilterable(context, href)) access[type] = { unfilterable: true }
    return
  }
  // What a visitor may read of it.
  const entry = await accessTo(context, reading.langcode, href, full, {})
  if (entry) access[type] = entry
  const ids = [...reading.phantom[href]!]
  if (!ids.length) return
  access[type] = { ...access[type], phantom: ids }
  // With its data in the dump, a phantom filters and sorts as Drupal's does, and is never served.
  for (const id of ids) {
    const attributes = await options.phantomData?.(type, id)
    // Without its data it still takes its place, and answers 403 by its id.
    full.push({ type, id, ...(attributes ? { attributes } : {}) })
    if (!attributes) log(`  ${type}: ${id} is omitted for every user and has no data, so no filter finds it`)
  }
}

/**
 * A type whose entity query refuses JSON:API's offset, as Drupal Canvas's config entity query does, is recorded
 * refusing one, so the engine fails a page past the first where Drupal does.
 */
const recordOffset = async (context: RecordContext, type: string, href: string): Promise<void> => {
  const { client, log } = context
  const offset = `${context.pathOf(href)}?page%5Boffset%5D=0`
  // A server's failure is tried again, as a collection's page is, so only one that stays is recorded.
  // That goes for a 503 too, which stops the build at any other request.
  const refusal = apart(scrub(await getSteady(client, offset, {}, CACHED, { keepUnavailable: true }), context.exclusion), context.cache)
  if (refusal.status < 500) return
  // Only JSON:API's own error is recorded, as the engine points its via link at each request. Anything else, such
  // as a proxy's page, is not Drupal's answer.
  if (Array.isArray((refusal.body as { errors?: unknown } | null)?.errors)) {
    context.recorded[`GET ${offset}`] = refusal
    log(`  ${type}: refuses page[offset], answering ${refusal.status}`)
  } else log(`  ${type}: page[offset] answered ${refusal.status} without a JSON:API error, so nothing is recorded`)
}

/** Records one type, from the resources the build read of it. */
const recordType = async (context: RecordContext, reading: LanguageReading, type: string, href: string, collected: Resource[]): Promise<void> => {
  const { options, exclusion, snapshot } = context
  const full = options.exclude ? collected.filter((resource) => !options.exclude!(resource)) : collected
  for (const resource of collected) if (!full.includes(resource)) exclusion.ids.add(idOf(resource))
  await readVisitor(context, reading, type, href, full)
  // A type a visitor may not list refuses every filter, which says nothing of its fields.
  if (reading.langcode === options.defaultLanguage) {
    const asked = new Map<string, Answer>()
    // A type without resources has its hidden fields asked for alone.
    let spared = context.failing?.of(type, full, false) ?? ASK_ALL
    if (full.length) ({ entry: reading.filters[type], spared } = await probeFilters(context, type, href, full, !reading.access[type]?.forbidden, asked))
    if (options.hiddenFields) await probeHidden(context, reading, type, href, full, asked, spared)
  }
  reading.listed[type] = full
  if (full.length) {
    reading.resources[type] = full
    snapshot.write(`resources/${reading.langcode}/${type}.json.gz`, full)
  }
  await recordOffset(context, type, href)
}

/**
 * Records every type a language's index links, then what a visitor may read of them.
 *
 * @param context - The recording.
 * @param reading - The language, with its index's links. It is filled in as each type is read.
 */
export const recordCollections = async (context: RecordContext, reading: LanguageReading): Promise<void> => {
  const { options, snapshot, log, pathOf } = context
  const { langcode, access, resources } = reading
  /** The index's links that answer one resource, recorded once every type is read, so what is excluded is known. */
  const singles: string[] = []
  for (const [type, link] of Object.entries(reading.links)) {
    if (type === 'self' || !link || skipped(type) || options.skipTypes?.includes(type)) continue
    const { client, tail } = watchTail(context.client)
    const collected = await collect({ ...context, client }, langcode, link.href, context.authorized(), reading.phantom[link.href] = new Set()).catch((err: unknown) => {
      // A token Drupal goes on refusing would leave out every type read after it.
      throw err instanceof TokenRefusedError ? new TokenRefusedError(`GET ${link.href}`, err.advice, `the build would leave ${type} out`) : err
    })
    // One resource, or none, is a route's answer and no type's: the engine would answer a type with a list.
    if (collected === SINGLE) {
      singles.push(pathOf(link.href))
      continue
    }
    if (typeof collected === 'number') {
      const why = collected === UNREADABLE ? 'nothing readable, and a second page the site cannot serve' : collected === SKIPPED ? 'skipped by the config' : collected
      log(`  ${type}: ${why}, left out`)
      continue
    }
    const last = tail()
    if (last) reading.tails[type] = last
    await recordType(context, reading, type, link.href, collected)
  }
  for (const path of singles) await record(context, path)
  if (Object.keys(access).length) snapshot.write(`access/${langcode}.json.gz`, access)
  if (langcode === options.defaultLanguage) {
    snapshot.write('filters.json.gz', filtersFile(reading))
    for (const line of matchingFields(reading.hidden)) log(line)
  }
  log(`${langcode}: ${Object.keys(resources).length} types, ${Object.values(resources).reduce((n, list) => n + list.length, 0)} resources, ${Object.keys(access).length} types with limited access`)
}
