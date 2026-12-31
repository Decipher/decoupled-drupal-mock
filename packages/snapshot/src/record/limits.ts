/**
 * The limits a config sets on how much of a type is read. It reads such a type as the build and as a visitor, both in one
 * order, and stops at the limit. It also gives what the manifest, the report and the log say of it. It writes nothing.
 */

import type { Document, Resource } from 'decoupled-drupal-mock'
import { matches } from '../sanitize/names.ts'
import { closest } from '../sanitize/policy.ts'
import type { LimitReport } from '../sanitize/report.ts'
import type { SiteAnswer, SiteClient } from '../site/client.ts'
import { SiteError } from '../site/errors.ts'
import type { VisitorRead } from './access.ts'
import type { LanguageReading, RecordContext } from './context.ts'
import { idKeyOf, offsetIn, PAGE, valueAt } from './gaps.ts'
import { collect, getSteady, remembering } from './pages.ts'

/** How much of a type is read: so many of the newest, or of the first in the order that the site lists them in. */
export type TypeLimit = { newest: number } | { first: number }
type Order = 'newest' | 'first'

/** A type that was read as far as its limit, in one language. A type that has no more than that is not one. */
export interface LimitedType {
  limit: TypeLimit
  /** The order it was read in, which is `first` where it could not be read newest first. */
  order: Order
  /** What was read of it. */
  ids: ReadonlySet<string>
  /** How many the reader gets, where the last page that was read tells. */
  total?: number
}

/** What was read of a type. */
export interface TypeRead {
  /** The resources, or the status of a type that cannot be listed, as `collect` gives it. */
  collected: Resource[] | number
  /** Set where the type has more than was read. */
  limited?: LimitedType
  /** Gives what a visitor reads of those. */
  visitorRead?: VisitorRead
  /** The client for what is asked of the type next. It has the answers that this got for single resources. */
  client?: SiteClient
}

/** The query that sorts by creation time. Two of one time are told apart by their UUID, so that two reads agree. */
const SORTS: Record<Order, string> = { newest: `sort=${encodeURIComponent('-created,id')}&`, first: '' }

const mostOf = (limit: TypeLimit): number => 'newest' in limit ? limit.newest : limit.first
const orderOf = (limit: TypeLimit): Order => 'newest' in limit ? 'newest' : 'first'
/** A limit in words, such as `newest 500`. */
export const limitText = (limit: TypeLimit): string => `${orderOf(limit)} ${mostOf(limit)}`

/** The limit of a type: by the exact rule, then the longest pattern, then the one that reads the least. */
export const limitOf = (limits: Record<string, TypeLimit> | undefined, type: string): TypeLimit | undefined =>
  closest(Object.entries(limits ?? {}).filter(([pattern]) => matches(pattern, type)), ([pattern]) => pattern, ([, limit]) => mostOf(limit))?.[1]

/** A part of a list, with what was omitted from it, whether the list goes on and the place it was read to. */
interface Part { resources: Resource[], omitted: Set<string>, more: boolean, end: number }

/** What is read, and as whom. */
interface Asked { langcode: string, href: string, headers: Record<string, string>, order: Order }

/**
 * Tells when to stop reading a list that the reader gets none of. A limit counts what the reader gets, so it is never met
 * there. The start of a list can also be hidden while the rest is not, as with old content that is unpublished. So once
 * as many places are read as the limit has, a page in the order of the ids is asked for, which are random. The list is
 * read on where that has a resource, or is refused.
 *
 * @param client - The client that is asked. It must not be one that watches the pages of the list.
 * @param path - The type's collection, as a path.
 * @param headers - The reader's credentials.
 * @param most - How many the limit has.
 */
const watchForNone = (client: SiteClient, path: string, headers: Record<string, string>, most: number): (resources: Resource[], end: number) => Promise<boolean> => {
  let asked = false
  return async (resources, end) => {
    if (asked || resources.length || end < most) return false
    asked = true
    const { status, body } = await client.get(`${path}?sort=id&page%5Blimit%5D=${PAGE}`, headers)
    const { data } = Object(body) as Document
    return status === 200 && Array.isArray(data) && !data.length
  }
}

/** Reads a list until there is enough of it. */
const readUntil = async (context: RecordContext, { langcode, href, headers, order }: Asked, isEnough: (resources: Resource[], end: number) => boolean | Promise<boolean>): Promise<Part | number> => {
  const omitted = new Set<string>()
  let [more, end] = [false, 0]
  // A list that cannot be sorted is not a broken one.
  const found = await collect({ ...context, broken: order === 'first' ? context.broken : [] }, langcode, href, headers, omitted, {
    sort: SORTS[order],
    enough: (resources, path, goesOn) => {
      more = goesOn
      end = offsetIn(path) + PAGE
      return isEnough(resources, end)
    },
  })
  return typeof found === 'number' ? found : { resources: found, omitted, more, end }
}

/** What a visitor gets of the resources that are kept. */
interface VisitorPart extends Part {
  /** Set where the visitor's list ended without a resource, kept or not. */
  empty: boolean
}

/** Reads what a visitor gets of the resources that are kept. It asks for no page past the last one of them. */
const readKeptAsVisitor = async (context: RecordContext, asked: Asked, kept: ReadonlySet<string>, end: number): Promise<VisitorPart | number> => {
  const { client, pathOf } = context
  const part = await readUntil(context, asked, (resources, reached) => {
    const seen = new Set(resources.map(({ id }) => id))
    // Both lists have one order, so a resource that is not kept comes after all that are.
    return reached >= end || [...kept].every((id) => seen.has(id)) || (resources.length > 0 && !kept.has(resources.at(-1)!.id))
  })
  if (typeof part === 'number') return part
  const seen = part.resources.filter(({ id }) => kept.has(id))
  const read = new Set(seen.map(({ id }) => id))
  // Without a sort Drupal promises no order, and a visitor's list is another query. So one that is not in it is asked for.
  for (const id of asked.order === 'first' ? kept : []) {
    if (read.has(id)) continue
    const path = `${pathOf(asked.href)}/${id}`
    const { status, body } = await getSteady(client, path, {}, [])
    // A failure says nothing of what a visitor may read, and the snapshot would have it for a refusal.
    if (status >= 500) throw new SiteError(`GET ${path} answered ${status}, so whether a visitor may read it is not known. Record again, or leave its type out with \`skipTypes\`.`)
    if (status === 200) seen.push((body as Document).data as Resource)
  }
  return { ...part, empty: !part.resources.length && !part.more, resources: seen, omitted: new Set([...part.omitted].filter((id) => kept.has(id))) }
}

/**
 * Puts resources that were read newest first in the order that the site lists them in, as far as the start of its list tells.
 * The ones that are not there go by their internal id, in the direction that the start has.
 *
 * @param resources - The resources. They are moved.
 * @param start - The first page of the list, in the site's own order.
 */
export const putInSiteOrder = (resources: Resource[], start: SiteAnswer): void => {
  const { data } = Object(start.body) as Document
  const listed = start.status === 200 && Array.isArray(data) ? data : []
  const key = idKeyOf([...listed, ...resources])
  const idIn = (resource: Resource): number => key ? Number(valueAt(resource, key)) : 0
  const falls = listed.length > 1 && listed.every((resource, index) => !index || idIn(resource) < idIn(listed[index - 1]!))
  const places = new Map(listed.map(({ id }, index) => [id, index]))
  const placeOf = ({ id }: Resource): number => places.get(id) ?? listed.length
  resources.sort((a, b) => placeOf(a) - placeOf(b) || (idIn(a) - idIn(b)) * (falls ? -1 : 1))
}

/**
 * Reads a type as far as its limit. Where the site has no more than that, the type is read as one without a limit is.
 *
 * @param context - The recording. A visitor's list is read with its client.
 * @param client - The client that the build's own list is read with.
 * @param langcode - The language it is read in.
 * @param href - The type's collection.
 * @param limit - The limit.
 * @param omitted - Takes the ids Drupal reports as omitted, of a type that is read whole.
 */
export const readLimited = async (context: RecordContext, client: SiteClient, langcode: string, href: string, limit: TypeLimit, omitted: Set<string>): Promise<TypeRead> => {
  const most = mostOf(limit)
  const visitor = { ...context, client: remembering(context.client) }
  const own = { langcode, href, headers: context.authorized() }
  const hasNone = watchForNone(context.client, context.pathOf(href), own.headers, most)
  const readIn = async (asked: Order): Promise<TypeRead> => {
    const fallBack = asked === 'newest' ? () => readIn('first') : undefined
    let order = asked
    let part = await readUntil({ ...context, client }, { ...own, order }, async (resources, end) => resources.length >= most || await hasNone(resources, end))
    if (typeof part === 'number') return fallBack?.() ?? { collected: part }
    /** The list that tells how many there are. */
    let latest: Part = part
    if (part.resources.length <= most && !part.more) {
      // The list of the site is in its own order, and has places that a sorted one leaves out.
      const whole = fallBack ? await readUntil({ ...context, client }, { ...own, order: 'first' }, async (resources, end) => resources.length > most || await hasNone(resources, end)) : part
      if (typeof whole === 'number') return { collected: whole }
      if (whole.resources.length <= most && !whole.more) {
        for (const id of [...part.omitted, ...whole.omitted]) omitted.add(id)
        return { collected: whole.resources }
      }
      latest = whole
      // Where the site has more by now than it had in the sorted list, what that list had is kept, as the newest then.
      // Where the sorted list had none, or the reader gets no more than the limit, it goes by the order of the site.
      if (!part.resources.length || whole.resources.length <= most) [part, order] = [whole, 'first']
    }
    const kept = part.resources.slice(0, most)
    const ids = new Set(kept.map(({ id }) => id))
    const limited: LimitedType = { limit, order, ids, ...(latest.more ? {} : { total: latest.resources.length }) }
    if (!context.hasToken) return { collected: kept, limited }
    const seen = await readKeptAsVisitor(visitor, { langcode, href, headers: {}, order }, ids, part.end)
    // A visitor who may list the type and not sort it so is read in the other order, and so is the build then. Some sites
    // refuse the sort, and others answer it with an empty list. Such a list is only wrong where the other order has some.
    const refused = typeof seen === 'number'
    if (fallBack && (refused || (seen.empty && ids.size))) {
      const start = await readUntil(visitor, { langcode, href, headers: {}, order: 'first' }, () => true)
      if (typeof start !== 'number' && (refused || start.resources.length)) return fallBack()
    }
    const visitorRead: VisitorRead = async (named) => {
      if (typeof seen === 'number') return seen
      for (const id of seen.omitted) named.add(id)
      return seen.resources
    }
    return { collected: kept, limited, visitorRead, client: visitor.client }
  }
  return readIn(orderOf(limit))
}

/** What is said of a type with nothing that the reader gets in the places that were read, which are not all it has. */
const NONE_FOUND = 'Nothing that this reader gets was found in the places that were read. Later ones can have some, so raise or remove the limit to look further'

/** The line that says how far a type was read. */
export const limitLine = (type: string, { limit, order, total, ids }: LimitedType): string => {
  const part = `the ${order} ${mostOf(limit)}${total === undefined ? '' : ` of ${total}`}`
  const read = order === orderOf(limit) ? `${part} were read` : `it could not be read newest first, so ${part} in the order of the site were ${ids.size ? 'kept' : 'read'}`
  return `  ${type}: ${read}, and the rest were not${ids.size ? '' : `. ${NONE_FOUND}`}`
}

/** The types that were limited, with how many resources of each the snapshot has. A type that is left out is none. */
export const limitedTypesOf = ({ languages, sanitizer }: Pick<RecordContext, 'languages' | 'sanitizer'>): Array<{ type: string, limit: TypeLimit, order?: 'first', kept: number, of?: number }> => {
  const readings: LanguageReading[] = Object.values(languages)
  const types = [...new Set(readings.flatMap(({ limited }) => Object.keys(limited)))].filter((type) => !sanitizer?.leavesOut(type)).sort()
  return types.map((type) => {
    const reads = readings.flatMap(({ limited }) => limited[type] ?? [])
    const { limit, total } = reads[0]!
    const kept = new Set(readings.flatMap(({ resources }) => (resources[type] ?? []).map(({ id }) => id))).size
    return { type, limit, ...(reads.some(({ order }) => order !== orderOf(limit)) ? { order: 'first' as const } : {}), kept, ...(total === undefined ? {} : { of: total }) }
  })
}

/** What the report says of the limited types. */
export const limitReports = (context: Pick<RecordContext, 'languages' | 'sanitizer'>): LimitReport[] => limitedTypesOf(context).map(({ limit, ...rest }) => ({ ...rest, rule: limitText(limit) }))

/** The limits that no type of the site fits, by their keys. */
export const unusedLimits = ({ options, languages }: Pick<RecordContext, 'options' | 'languages'>): string[] => {
  const types = Object.values(languages).flatMap(({ links }) => Object.keys(links))
  return Object.keys(options.limits ?? {}).filter((pattern) => !types.some((type) => matches(pattern, type))).map((pattern) => `limits.${pattern}`)
}

/** The lines on limits that had no effect. A sanitized recording names the ones that fit nothing with its other rules. */
export const limitNotes = (context: Pick<RecordContext, 'options' | 'languages' | 'sanitizer'>): string[] => {
  const { options, languages, sanitizer } = context
  const accounts = [...new Set(Object.values(languages).flatMap(({ links }) => Object.keys(links)))].filter((type) => sanitizer?.readsLater(type) && limitOf(options.limits, type))
  return [
    ...accounts.map((type) => `\`limits\` does not hold for ${type}, as only the accounts that are kept are read, each by its id.`),
    ...(sanitizer ? [] : unusedLimits(context).map((rule) => `\`${rule}\` matched nothing on the site. Check how it is spelt.`)),
  ]
}
