/**
 * One collection read to its end, page by page, as any reader. It decides when a page is read again and when a type
 * cannot be read whole. It writes nothing.
 */

import type { Document, Resource } from 'decoupled-drupal-mock'
import { takeOff } from '../preferred-language.ts'
import { uriOf } from '../read-client.ts'
import type { SendOptions, SiteAnswer, SiteClient } from '../site/client.ts'
import { SiteError } from '../site/errors.ts'
import { NO_ANSWER } from './context.ts'
import type { RecordContext, RecordOptions } from './context.ts'
import { nameOf } from './places.ts'
import { reasonOf, saidBy } from './site-reason.ts'
import { gather, MOST_TEXT } from './text-size.ts'

/** What `collect` gives for a type it could read none of, past a page the site cannot serve. No status says that. */
export const UNREADABLE = -1
/** What `collect` gives for an index link that is no collection, such as Commerce API's `/jsonapi/current-store`. */
export const SINGLE = -2
/** What `collect` gives for a type whose first page did not come in time. */
export const TIMED_OUT = -3

/**
 * Reads a path, and up to twice more while the server fails. A 503 is not read again here, as the client has waited and
 * tried again already.
 */
export const getSteady = async (client: SiteClient, path: string, headers: Record<string, string>, keep: string[], options?: SendOptions): Promise<SiteAnswer> => {
  const read = (): Promise<SiteAnswer> => client.get(path, headers, keep, options)
  let answer = await read()
  for (let attempt = 0; attempt < 2 && answer.status >= 500 && answer.status !== 503; attempt++) answer = await read()
  return answer
}

/**
 * Reads the first page of a collection. One that does not come in time is noted as broken, as one that answers a 5xx is,
 * and is not asked for again, as each try takes the whole time. The client has counted it as a failure by then, and
 * has stopped if it is the site that fails.
 *
 * @returns The page, or nothing when it did not come in time. Without a list of broken collections that is an error.
 */
export const firstPage = async ({ client, broken }: Pick<RecordContext, 'client' | 'broken'>, langcode: string, href: string, path: string, headers: Record<string, string>, keep: string[]): Promise<SiteAnswer | undefined> => {
  try {
    return await getSteady(client, path, headers, keep)
  } catch (err) {
    if (!broken || !(err instanceof SiteError) || !err.timedOut) throw err
    broken.push({ langcode, href, status: NO_ANSWER })
    return undefined
  }
}

/** Reads a path that a recording can do without. It gives nothing for an answer that does not come in time. */
export const getInTime = async (client: SiteClient, path: string, headers: Record<string, string>, keep: string[]): Promise<SiteAnswer | undefined> => client.get(path, headers, keep, { probe: true, keepUnavailable: true }).catch((err: unknown) => {
  if (err instanceof SiteError && err.timedOut) return undefined
  throw err
})

/** A client that asks for a visitor's path once, as the refusal of a resource is read for what it says after it is met. */
export const remembering = (client: SiteClient): SiteClient => {
  const answers = new Map<string, SiteAnswer>()
  const get: SiteClient['get'] = async (path, headers = {}, ...rest) => {
    if (Object.keys(headers).length) return client.get(path, headers, ...rest)
    const answer = answers.get(path) ?? await client.get(path, headers, ...rest)
    // A server's failure is asked for again.
    if (answer.status < 500) answers.set(path, answer)
    return answer
  }
  return { ...client, get }
}

/**
 * Resources read by uuid, in the order Drupal lists a configuration type unsorted, as far as that is known. The first page
 * was read in the site's own order. What comes after it is put in the order of the names, as config storage lists them.
 * That is a guess: an entity type can have an order of its own, such as by weight.
 */
const afterPage = (first: string[], resources: Resource[]): Resource[] => {
  const name = (resource: Resource): string => nameOf(resource) ?? ''
  const places = new Map(first.map((id, index) => [id, index]))
  const placeOf = ({ id }: Resource): number => places.get(id) ?? first.length
  return resources.sort((a, b) => placeOf(a) - placeOf(b) || (name(a) < name(b) ? -1 : name(a) > name(b) ? 1 : 0))
}

/**
 * Stops at a page in another language than it was asked in.
 *
 * Drupal translates configuration into the interface language. A site that ranks the account's own language above the
 * prefix, as Umami does, would answer the build in that language under every prefix. A visitor has no language of its
 * own, so one read in another language means the site detects it before the URL.
 */
const checkLanguage = (page: SiteAnswer, path: string, langcode: string, headers: Record<string, string>, { baseUrl }: Pick<RecordOptions, 'baseUrl'>): void => {
  const answered = page.headers['content-language']
  // An account is read for what it may read, whatever language it reads it in.
  if (page.status !== 200 || !answered || answered === langcode || headers.cookie) return
  const advice = headers.authorization ? `The likely cause is the preferred language of the account that the recording reads as. Take it off with \`${takeOff(uriOf(baseUrl))}\` on the site, where \`<uid>\` is the id of the account` : 'Put URL detection first in the site\'s language detection'
  throw new SiteError(`GET ${path} answered in ${answered}, not ${langcode}. ${advice}, and record again.`)
}

/** The ids of what a page omits. */
export const omittedOn = ({ meta }: Document): string[] => {
  const left = (meta?.omitted as { links?: Record<string, { href: string }> } | undefined)?.links || {}
  return Object.entries(left).flatMap(([key, item]) => key !== 'help' && item?.href ? [item.href.split('/').pop()!] : [])
}

/** How much of a list is read, and in which order. */
export interface Reach {
  /** The sort, as the start of a query. The site's own order by default. */
  sort: string
  /** Whether there is enough after a page, given all that was read, the path of the page and whether another follows. */
  enough: (resources: Resource[], path: string, more: boolean) => boolean | Promise<boolean>
}

/**
 * What is wrong with the pages read so far, or nothing. Drupal lists configuration that the request has already loaded
 * first, so two pages of a type can be cut from two orders. A resource on both means another is on neither, and the dump
 * would leave it out.
 *
 * @param resources - The resources of the pages.
 * @param next - The page to read next, or nothing after the last one.
 * @param seen - The pages that were read.
 */
const faultOf = (resources: Resource[], next: string | undefined, seen: Set<string>): string | undefined => {
  if (next) return seen.has(next) ? 'a page links back to one that was read' : undefined
  const repeated = resources.length - new Set(resources.map((resource) => resource.id)).size
  return repeated ? `its pages repeat ${repeated} of ${resources.length} resources` : undefined
}

/** The page of a list in order of its id that follows an id, or nothing where a page was empty. */
const pageAfter = (startById: string, last: string | undefined): string | undefined => (last === undefined ? undefined : `${startById}&filter%5Bafter%5D%5Bcondition%5D%5Bpath%5D=id&filter%5Bafter%5D%5Bcondition%5D%5Boperator%5D=%3E&filter%5Bafter%5D%5Bcondition%5D%5Bvalue%5D=${encodeURIComponent(last)}`)

/**
 * Every resource of a type, page by page, as the given user reads it.
 *
 * Every URL that the recorder builds has its parameters in one order: `sort`, `page[offset]`, `page[limit]`, `filter`.
 * Drupal's `next` links have the offset before the limit too, and keep the rest as it was asked for.
 *
 * @param context - The recording.
 * @param langcode - The language it is read in.
 * @param href - The type's collection.
 * @param headers - The reader's credentials, or none for a visitor.
 * @param omitted - Takes the ids Drupal reports as omitted, which it reads into a page and does not serve.
 * @param reach - How much of it is read. All of it by default.
 * @returns The resources, or the status of a type that cannot be listed, `UNREADABLE`, `SINGLE` or `TIMED_OUT`.
 * @throws {ConfigError} When the type has more text than a snapshot can hold.
 */
export const collect = async (context: Pick<RecordContext, 'client' | 'log' | 'pathOf' | 'broken'> & { options: Pick<RecordOptions, 'baseUrl'> }, langcode: string, href: string, headers: Record<string, string>, omitted: Set<string>, reach: Reach = { sort: '', enough: () => false }): Promise<Resource[] | number> => {
  const { client, log, pathOf } = context
  const collection = pathOf(href)
  const start = `${collection}?${reach.sort}page%5Blimit%5D=50`
  const startById = `${collection}?sort=id&page%5Blimit%5D=50`
  const { resources, add, startOver } = gather(MOST_TEXT)
  const seen = new Set<string>()
  let next: string | undefined = start
  let first = true
  /** The ids of the first page in the site's own order, once the type is read in order of its id. */
  let byId: string[] | undefined
  let reads = 1
  while (next) {
    seen.add(next)
    // A server's failure is tried again; one that stays, or a later page refused, would leave a type half read.
    const page = first ? await firstPage(context, langcode, href, next, headers, ['content-language']) : await getSteady(client, next, headers, ['content-language'])
    if (!page) return TIMED_OUT
    checkLanguage(page, next, langcode, headers, context.options)
    // Drupal Canvas replaces the config entity query with one that cannot take JSON:API's offset, so a type past one
    // page is read in order of its id. Nothing readable so far means nothing the crawl could read of the rest.
    if (page.status >= 500 && !first && !byId && /array_slice/.test(JSON.stringify(page.body))) {
      if (!resources.length) return UNREADABLE
      byId = resources.map(({ id }) => id)
      startOver()
      next = startById
      continue
    }
    // A collection that fails from its first page on is broken by itself: the client stops when it is the site. A preset
    // is recorded from a site its author can repair, so there it stops the build.
    if (page.status >= 500 && first && context.broken) {
      context.broken.push({ langcode, href, status: page.status, body: page.body })
      return page.status
    }
    // A recording has not read yet which names it replaces, so it repeats nothing of the site's words here.
    if (page.status >= 500 || (!first && page.status !== 200)) throw new SiteError(`GET ${next} answered ${page.status}: the snapshot would hold part of ${href}.${context.broken ? '' : saidBy(reasonOf(page.body))} Name the type in \`skipTypes\` to leave it out.`)
    if (page.status !== 200) return page.status
    const document = page.body as Document
    if (!Array.isArray(document.data)) {
      if (!first) throw new SiteError(`GET ${next} answered no list: the snapshot would hold part of ${href}.`)
      return SINGLE
    }
    first = false
    add(document.data as Resource[])
    for (const id of omittedOn(document)) omitted.add(id)
    const link = document.links?.next
    const done = await reach.enough(resources, next, !!link)
    // The link can be in another language: Drupal caches a page of files for every language, with the links it had first.
    next = link && !done ? pathOf(link.href).replace(/^[^?]*/, collection) : undefined
    if (byId && !done) next = pageAfter(startById, (document.data as Resource[]).at(-1)?.id)
    const fault = faultOf(resources, next, seen)
    if (fault) {
      const found = `${collection}: ${fault}`
      if (client.asksOnce) throw new SiteError(`${found}, so the snapshot would lack others. They would have to be read again, which \`politeness.askOnce\` rules out. Set it to false, or name the type in \`skipTypes\`.`)
      if (reads === 3) throw new SiteError(`${found}, so the snapshot would lack others. Record again once the site has settled.`)
      log(`  ${found}, so it is read again`)
      reads++
      startOver()
      seen.clear()
      first = true
      byId = undefined
      next = start
    }
  }
  return byId ? afterPage(byId, resources) : resources
}
