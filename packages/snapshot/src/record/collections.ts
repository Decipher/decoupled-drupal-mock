/**
 * Every type a language's index links: its resources, what a visitor may read of them and how it filters. It writes the
 * resources, the access and the filters, and decides which types are left out.
 */

import type { Resource } from 'decoupled-drupal-mock'
import { NEVER_READ } from '../sanitize/defaults.ts'
import { matches } from '../sanitize/names.ts'
import { SKIPPED } from '../site/client.ts'
import type { SiteAnswer, SiteClient } from '../site/client.ts'
import { TokenRefusedError } from '../site/errors.ts'
import { accessTo, unfilterable } from './access.ts'
import type { AskLater, VisitorRead } from './access.ts'
import { apart, CACHED } from './cache.ts'
import { NO_ANSWER } from './context.ts'
import type { LanguageReading, RecordContext } from './context.ts'
import { idOf, scrub } from './exclude.ts'
import { ASK_ALL } from './failing-probes.ts'
import { BELOW_ID, probeFilters } from './filters.ts'
import type { Answer } from './filters.ts'
import { accessWithGaps, findGaps, keptGaps, watchPages } from './gaps.ts'
import type { ReadPage } from './gaps.ts'
import { filtersFile, matchingFields, probeHidden } from './hidden-fields.ts'
import { limitLine, limitOf, putInSiteOrder, readLimited } from './limits.ts'
import type { TypeRead } from './limits.ts'
import { keepOrder } from './order.ts'
import { collect, getInTime, getSteady, SINGLE, TIMED_OUT, UNREADABLE } from './pages.ts'
import { placePhantoms, resourcesFile, takeCopies } from './phantoms.ts'
import { watchCount } from './progress.ts'
import { withVisitorLinks } from './reader-links.ts'
import { keyOf, record } from './routes.ts'
import { cannotList } from './skip-types.ts'
import { watchTail } from './tail.ts'

/** Whether no build reads a type, such as Simple OAuth's tokens, which hold each token's identifier. */
const isNeverRead = (type: string): boolean => NEVER_READ.some((pattern) => matches(pattern, type))

/**
 * What a build without a token learns of a visitor's access from its own read, which was a visitor's. No other reader
 * tells whether what Drupal omitted is refused to everyone, so to this snapshot it is.
 */
const readAsVisitor = async (context: RecordContext, reading: LanguageReading, type: string, href: string, full: Resource[]): Promise<void> => {
  const { access } = reading
  // Its filter guard is learned from that read.
  if (full.length && await unfilterable(context, href)) access[type] = { unfilterable: true }
  const named = [...reading.phantom[href]!]
  // A preset without a token is recorded without them, as it was.
  if (!context.omissions || !named.length) return
  const read = new Set(full.map(({ id }) => id))
  const phantom = named.filter((id) => !read.has(id))
  access[type] = { ...access[type], omitted: named, ...(phantom.length ? { phantom } : {}) }
  await placePhantoms(context, type, phantom, full)
}

/**
 * Puts the visitor's links in the place of the administrator's, as every reader of the snapshot gets the same copy. A preset
 * keeps the administrator's.
 */
const shareLinks = (reading: LanguageReading, type: string, full: Resource[], seen: Resource[]): void => {
  const visitors = new Map(seen.map((resource) => [resource.id, resource]))
  for (const [index, own] of full.entries()) {
    const { resource, lost } = withVisitorLinks(own, visitors.get(own.id))
    full[index] = resource
    if (lost.length) (reading.lostLinks[type] ??= {})[own.id] = lost
  }
}

/**
 * Learns what a visitor may read of a type, and places among its resources the ones no user reads.
 *
 * @returns What a visitor got of it, in its order. None where the build's own read was a visitor's.
 */
const readVisitor = async (context: RecordContext, reading: LanguageReading, type: string, href: string, full: Resource[], read?: VisitorRead): Promise<Resource[]> => {
  const { access } = reading
  if (!context.hasToken) {
    await readAsVisitor(context, reading, type, href, full)
    return []
  }
  // What a visitor may read of it.
  let seen: Resource[] = []
  // Nothing needs the refusals of a type that turns out to be dropped.
  const later: AskLater = (ask) => {
    context.waiting.push({ type, ask: async () => { if (!Object.keys(await ask()).length) delete access[type]!.refusals } })
  }
  const entry = await accessTo(context, reading.langcode, href, full, {}, async (omitted) => {
    const answer = await (read ? read(omitted) : collect(context, reading.langcode, href, {}, omitted))
    if (typeof answer !== 'number') seen = answer
    return answer
  }, context.sanitizer?.isUndecided(type) ? later : undefined)
  if (entry) access[type] = entry
  if (context.readOnly) shareLinks(reading, type, full, seen)
  if (!reading.phantom[href]!.size) return seen
  const ids = takeCopies(context, reading, href, seen)
  access[type] = { ...access[type], phantom: ids }
  await placePhantoms(context, type, ids, full, reading.copies[href])
  return seen
}

/**
 * A type whose entity query refuses JSON:API's offset, as Drupal Canvas's config entity query does, is recorded
 * refusing one, so the engine fails a page past the first where Drupal does.
 *
 * @returns What a visitor got.
 */
const recordOffset = async (context: RecordContext, type: string, href: string): Promise<SiteAnswer> => {
  const { client, log } = context
  const offset = `${context.pathOf(href)}?page%5Boffset%5D=0`
  // A server's failure is tried again, as a collection's page is, so only one that stays is recorded.
  // That goes for a 503 too, which stops the build at any other request.
  const answer = await getSteady(client, offset, {}, CACHED, { keepUnavailable: true })
  if (answer.status < 500) return answer
  const refusal = apart(scrub(answer, context.exclusion), context.cache)
  // Only JSON:API's own error is recorded, as the engine points its via link at each request. Anything else, such
  // as a proxy's page, is not Drupal's answer.
  if (Array.isArray((refusal.body as { errors?: unknown } | null)?.errors)) {
    context.recorded[`GET ${offset}`] = refusal
    log(`  ${type}: refuses page[offset], answering ${refusal.status}`)
  } else log(`  ${type}: page[offset] answered ${refusal.status} without a JSON:API error, so nothing is recorded`)
  return answer
}

/**
 * Records one type, from the resources the build read of it.
 *
 * @param context - The recording.
 * @param reading - The language. What is learned is put in it.
 * @param type - The resource type.
 * @param href - Its collection.
 * @param collected - What the build read of it.
 * @param visitorRead - Reads it as a visitor. The whole collection by default.
 * @param pages - The pages it was read in. None for a type that is not read by its list, or not to its end.
 */
export const recordType = async (context: RecordContext, reading: LanguageReading, type: string, href: string, collected: Resource[], visitorRead?: VisitorRead, pages?: ReadPage[]): Promise<void> => {
  const { options, exclusion, snapshot } = context
  const ids = collected.map(({ id }) => id)
  const full = options.exclude ? collected.filter((resource) => !options.exclude!(resource)) : collected
  for (const resource of collected) if (!full.includes(resource)) exclusion.ids.add(idOf(resource))
  const seen = await readVisitor(context, reading, type, href, full, visitorRead)
  // A type a visitor may not list refuses every filter, which says nothing of its fields.
  if (reading.langcode === options.defaultLanguage) {
    const asked = new Map<string, Answer>()
    // A type without resources has its hidden fields asked for alone.
    let spared = context.failing?.of(type, full, false) ?? ASK_ALL
    if (full.length) ({ entry: reading.filters[type], spared } = await probeFilters(context, type, href, full, !reading.access[type]?.forbidden, asked))
    const below = asked.get(BELOW_ID)?.status
    if (below !== undefined && below !== 200 && below !== 400) (reading.unsure ??= new Set()).add(type)
    if (options.hiddenFields) await probeHidden(context, reading, type, href, full, asked, spared)
  }
  const second = await recordOffset(context, type, href)
  const limited = reading.limited[type]
  if (limited?.order === 'newest') putInSiteOrder(full, second)
  // The pages of a list that was read by id are none of the site's own order.
  if (collected.length && pages?.length === 0) context.log(`  ${type}: the site refuses an offset, so all after its first page is in the order of the names and not in the site's`)
  // A type that was not read whole keeps the order it was read in.
  if (!limited) reading.places[type] = await keepOrder(context, { type, href, build: ids, visitor: seen.map(({ id }) => id), second, pages: pages ?? [] }, full)
  reading.listed[type] = full
  if (!full.length) return
  reading.resources[type] = full
  snapshot.write(resourcesFile(reading.langcode, type), full)
}

/**
 * Records what a visitor gets from a collection that failed, once the rest is read. Its first page is asked for under
 * another URL, so that a client that asks once sends it too. A site that is unavailable says nothing of the collection.
 */
const recordFailing = async ({ client, recorded, exclusion, cache, log }: RecordContext, type: string, path: string): Promise<void> => {
  const answer = await getInTime(client, path, {}, CACHED)
  if (!answer || answer.status < 500 || answer.status === 503) {
    log(`  ${type}: its failure did not last, so it is not recorded`)
    return
  }
  recorded[keyOf(path)] = apart(scrub(answer, exclusion), cache)
  log(`  ${type}: ${answer.status} is recorded as the answer of its collection`)
}

/** Reads a type as the build, as far as its limit where the config has one. Only `record` goes by the limits. */
const readType = async (context: RecordContext, client: SiteClient, reading: LanguageReading, type: string, href: string): Promise<TypeRead> => {
  const { langcode, phantom } = reading
  const omitted = phantom[href] = new Set()
  const limit = context.readOnly ? limitOf(context.options.limits, type) : undefined
  try {
    return limit ? await readLimited(context, client, langcode, href, limit, omitted) : { collected: await collect({ ...context, client }, langcode, href, context.authorized(), omitted) }
  } catch (err) {
    // A token Drupal goes on refusing would leave out every type read after it.
    throw err instanceof TokenRefusedError ? new TokenRefusedError(`GET ${href}`, err.advice, `the snapshot would lack ${type}`) : err
  }
}

/**
 * Whether what a link of the index answers is a route's answer and no type's. The engine would answer a type with a list,
 * so one resource or none is a route's. Drupal gives each resource of a type the name that the index links it by.
 */
const isRoute = (type: string, collected: Resource[] | number): boolean =>
  typeof collected === 'number' ? collected === SINGLE : collected.length > 0 && collected.every((resource) => resource.type !== type)

/**
 * Records every type a language's index links, but the accounts of a sanitized recording, which are read last.
 *
 * @param context - The recording.
 * @param reading - The language, with its index's links. It is filled in as each type is read.
 */
export const recordCollections = async (context: RecordContext, reading: LanguageReading): Promise<void> => {
  const { options, log, pathOf } = context
  /** The index's links that are no type's, recorded once every type is read, so what is excluded is known. */
  const routes: string[] = []
  /** The collections that failed, each a type and its path. */
  const failing: Array<[string, string]> = []
  for (const [type, link] of Object.entries(reading.links)) {
    const refused = cannotList(type)
    if (link && refused && reading.langcode === options.defaultLanguage) log(`  ${type}: skipped, as ${refused}`)
    if (!link || isNeverRead(type) || options.skipTypes?.includes(type) || context.sanitizer?.leavesOut(type) || context.sanitizer?.readsLater(type)) continue
    const { client: watched, pages } = watchPages(context.client)
    const { client, tail } = watchTail(watchCount(watched, (count) => context.progress?.type(reading.langcode, type, count, false)))
    const { collected, limited, visitorRead, client: next = context.client } = await readType(context, client, reading, type, link.href)
    if (isRoute(type, collected)) {
      log(`  ${type}: not a type, as it does not list resources of its name. It is recorded as a route`)
      delete reading.links[type]
      routes.push(pathOf(link.href))
      continue
    }
    if (typeof collected === 'number') {
      const why = collected === UNREADABLE ? 'nothing readable, and a second page the site cannot serve' : collected === SKIPPED ? 'skipped by the config' : collected === TIMED_OUT ? NO_ANSWER : collected
      log(`  ${type}: ${why}, left out`)
      if (collected >= 500) failing.push([type, pathOf(link.href)])
      continue
    }
    context.progress?.type(reading.langcode, type, collected.length, true)
    const last = tail()
    if (last) reading.tails[type] = last
    if (limited) {
      reading.limited[type] = limited
      log(limitLine(type, limited))
    }
    await recordType({ ...context, client: next }, reading, type, link.href, collected, visitorRead, limited ? undefined : pages())
    // The places of a list are those of all that the site has, so a type that was not read whole is given none.
    if (!limited && !reading.phantom[link.href]!.size) await findGaps(context, reading, type, link.href, pages())
  }
  for (const path of routes) await record(context, path)
  for (const [type, path] of failing) await recordFailing(context, type, path)
}

/** Sends the requests that waited for what is dropped, but for those of the types that are. */
export const askWaiting = async ({ waiting, sanitizer }: RecordContext): Promise<void> => {
  for (const { type, ask } of waiting) if (!sanitizer?.leavesOut(type)) await ask()
}

/**
 * Writes what was learned of a language's types besides their resources, once the last of them is read and what is dropped
 * is known. So what it logs is what the snapshot has.
 */
export const writeLearned = ({ options, snapshot, log, sanitizer }: RecordContext, reading: LanguageReading): void => {
  const { langcode, resources } = reading
  const access = accessWithGaps(reading)
  if (Object.keys(access).length) snapshot.write(`access/${langcode}.json.gz`, access)
  if (langcode === options.defaultLanguage) {
    snapshot.write('filters.json.gz', filtersFile(reading))
    for (const line of matchingFields(reading.hidden)) log(line)
  }
  for (const { type, count, lacksById } of keptGaps(reading, access)) {
    // What is written of a type that is left out has none.
    if (sanitizer?.leavesOut(type)) continue
    log(`  ${type}: ${count} of its resources may not be seen by this reader, and their places are kept`)
    if (lacksById) log(`  ${type}: their places by id are not kept, as ${lacksById}`)
  }
  log(`${langcode}: ${Object.keys(resources).length} types, ${Object.values(resources).reduce((n, list) => n + list.length, 0)} resources, ${Object.keys(access).length} types with limited access`)
}
