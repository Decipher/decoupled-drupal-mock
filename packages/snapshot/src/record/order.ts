/**
 * Settles the order of a type of configuration. Drupal lists the configuration a request has already loaded first, and a
 * request that finds some of it in a cache can load it in another order than the next one does. A visitor can also get
 * another order than the administrator each time. The recording is to have the order the site goes on giving a visitor.
 * This reads a list again and moves its resources. `places.ts` puts what the administrator is refused among them. It writes
 * nothing.
 */

import type { Document, Resource } from 'decoupled-drupal-mock'
import type { SiteAnswer } from '../site/client.ts'
import type { RecordContext } from './context.ts'
import type { ReadPage } from './gaps.ts'
import { isConfigType } from './hidden-fields.ts'
import { getInTime } from './pages.ts'
import { inPlace, isByName, namesOf, placeByList, placeByName } from './places.ts'
import type { Places } from './places.ts'

/** The sizes of the pages it is read again with. Each makes a URL of its own, which no cache has an answer for. */
const SIZES = [49, 48]

/** A type as each reader got its list, by the ids in their order. */
export interface TypeLists {
  type: string
  href: string
  /** What the build read. */
  build: string[]
  /** What a visitor got, where another reader than a visitor is the build's. */
  visitor: string[]
  /** The first page as a visitor got it next, which is the second read of a visitor's list. */
  second: SiteAnswer
  /** The pages that the build read. None where they are not in the site's own order. */
  pages: ReadPage[]
}

/** The ids on a page, or nothing for an answer that is no list. */
const idsOn = (answer: SiteAnswer | undefined): string[] | undefined => {
  const { data } = Object(answer?.body) as Document
  return answer?.status === 200 && Array.isArray(data) ? data.map(({ id }) => id) : undefined
}

/** Whether a list starts with some ids, in their order. */
const startsWith = (list: string[], ids: string[]): boolean => ids.every((id, index) => id === list[index])

/** Reads a list again, page by page. It gives nothing for one that fails or has other resources than before. */
const readAgain = async ({ client, pathOf }: RecordContext, href: string, headers: Record<string, string>, size: number, ids: string[]): Promise<string[] | undefined> => {
  const found: string[] = []
  for (let offset = 0, more = true; more; offset += size) {
    const answer = await getInTime(client, `${pathOf(href)}?page%5Boffset%5D=${offset}&page%5Blimit%5D=${size}`, headers, [])
    const page = idsOn(answer)
    if (!page) return undefined
    found.push(...page)
    more = !!(answer!.body as Document).links?.next
  }
  const known = new Set(ids)
  return found.length === ids.length && new Set(found).size === ids.length && found.every((id) => known.has(id)) ? found : undefined
}

/**
 * Reads a list again until two reads in a row agree, and gives the order of the last one.
 *
 * @param context - The recording.
 * @param lists - The type.
 * @param ids - The first read, in its order.
 * @param headers - Gives the credentials of the reader it is of.
 * @param page - The first page of the second read, where that was one of the same reader.
 */
const settle = async (context: RecordContext, { type, href }: TypeLists, ids: string[], headers: () => Record<string, string>, page?: string[]): Promise<string[]> => {
  if (page && startsWith(ids, page)) return ids
  let order = ids
  /** Whether a read agrees with the one before it. */
  let agrees = (found: string[]): boolean => startsWith(found, ids) || (!!page && startsWith(found, page))
  let settled = false
  for (const size of SIZES) {
    const found = await readAgain(context, href, headers(), size, ids)
    if (!found) {
      context.log(`  ${type}: Drupal gave it in another order, and it could not be read again, so the first one is kept`)
      return ids
    }
    order = found
    settled = agrees(found)
    if (settled) break
    agrees = (next) => startsWith(next, found)
  }
  if (!settled || !startsWith(order, ids)) context.log(settled ? `  ${type}: Drupal gave it in another order when it was read again, and the later one is kept` : `  ${type}: Drupal gives it in another order at each read, so a page of the mock can differ from the site's`)
  return order
}

/** Puts the ids that another list has too in the order of that list. The others keep their places. */
const follow = (ids: string[], list: string[]): string[] => {
  const all = new Set(ids)
  const shared = new Set(list.filter((id) => all.has(id)))
  const next = shared.values()
  return ids.map((id) => shared.has(id) ? next.next().value! : id)
}

/** Settles the lists of a type of configuration, for a build that may read them again. A preset's keeps what it read. */
const settled = async (context: RecordContext, lists: TypeLists): Promise<Pick<TypeLists, 'build' | 'visitor'>> => {
  const { build, visitor } = lists
  const page = idsOn(lists.second)
  // A type that refuses an offset cannot be read again by one.
  if (!context.readOnly || !page || Math.max(build.length, visitor.length) < 2) return lists
  const seen = new Set(visitor)
  return {
    visitor: visitor.length ? await settle(context, lists, visitor, () => ({}), page) : visitor,
    build: visitor.length && build.every((id) => seen.has(id)) ? build : await settle(context, lists, build, context.authorized, context.hasToken ? undefined : page),
  }
}

/** The page of the build's list that each id was on, by the place it holds. */
const pagesOf = (pages: ReadPage[]): Map<string, number> => new Map(pages.flatMap(({ ids, omitted }, page) => [...ids, ...omitted].map((id) => [id, page] as const)))

/** The order of the resources that the build read, with a line for a type whose readers get two orders. */
const readOrder = async (context: RecordContext, lists: TypeLists, isConfig: boolean): Promise<string[]> => {
  const { build, visitor } = isConfig ? await settled(context, lists) : lists
  const order = follow(build, visitor)
  if (startsWith(order, build)) return order
  const apart = `  ${lists.type}: a visitor gets it in another order than the administrator, and`
  if (!isConfig) {
    context.log(`${apart} the administrator's is kept`)
    return build
  }
  const seen = new Set(visitor)
  const unseen = build.filter((id) => !seen.has(id)).length
  context.log(`${apart} the visitor's is kept${unseen ? `. The ${unseen} that a visitor does not get keep the administrator's places` : ''}`)
  return order
}

/**
 * Puts the resources of a type in the order of the site. Configuration has the order that a visitor gets, and what a
 * visitor does not get keeps the place the administrator got it in. Content keeps the administrator's order, as the gaps
 * of its lists are counted in that.
 *
 * What the administrator is refused has the place that a visitor's list gives it. What nobody reads is placed by its
 * name, on the page that Drupal named it on.
 *
 * @param context - The recording.
 * @param lists - What each reader got.
 * @param full - The resources to put in order.
 * @returns The places, for an account's list to add to.
 */
export const keepOrder = async (context: RecordContext, lists: TypeLists, full: Resource[]): Promise<Places> => {
  const { type, build, visitor, pages } = lists
  const order = await readOrder(context, lists, isConfigType(context, type, full))
  const names = namesOf(full)
  // The pages are of the order that the build got.
  const places: Places = { order: [...order], pageOf: startsWith(order, build) ? pagesOf(pages) : new Map(), names, guessed: new Set() }
  const read = new Set(build)
  const refused = full.map(({ id }) => id).filter((id) => !read.has(id))
  placeByList(places, visitor, new Set(refused))
  const placed = new Set(places.order)
  placeByName(places, refused.filter((id) => !placed.has(id)))
  const { size } = places.guessed
  if (size && !isByName(places.order, names)) context.log(`  ${type}: ${size} that nobody reads ${size === 1 ? 'has' : 'have'} no known place, so where ${size === 1 ? 'it is' : 'they are'} in the list is a guess`)
  full.splice(0, full.length, ...inPlace(full, places))
  return places
}
