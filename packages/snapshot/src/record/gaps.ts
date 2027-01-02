/**
 * Finds where a list has places that no reader gets a resource for. Drupal cuts a list of content into pages first and
 * then leaves out what the reader may not see. With `jsonapi.debug` off it does not say so, and a page is only shorter.
 * This asks for parts of such a page until it is known after which resource each gap comes. It keeps no resource.
 */

import type { Access, Document, Resource } from 'decoupled-drupal-mock'
import { omitsQuietly, parseQuery } from 'decoupled-drupal-mock'
import type { SiteAnswer, SiteClient } from '../site/client.ts'
import type { LanguageReading, RecordContext } from './context.ts'
import { isConfigType } from './hidden-fields.ts'
import { getInTime, omittedOn } from './pages.ts'

/** What a visitor may read of a type, with the gaps in its list. The engine's own type has no word for them yet. */
export interface ListedAccess extends Access {
  /**
   * How many resources the reader may not see come directly after each one they do, by its id. The ones at the start of
   * the list are under an empty key.
   */
  gaps?: Record<string, number>
  /** The same places in the list sorted by the numeric id of the type, rising. */
  gapsById?: Record<string, number>
}

/** The gaps of one list: every id of it in its order, and the gaps after each. */
interface FoundGaps { order: string[], after: Record<string, number> }

/** What the search found in one language. */
export interface GapReading {
  /** The gaps of each type in the default order, and in the order of its id, or why those are not known. */
  types: Record<string, { listed: FoundGaps, byId: FoundGaps | string }>
  /** The types whose gaps could not be placed. */
  unplaced: string[]
  requests: number
}

/** The most resources Drupal puts on a page. */
export const PAGE = 50
/** The most requests for the gaps of one list. A type with more gaps than that takes is recorded without any. */
export const MOST_REQUESTS = 200

/** A page of a list as it was read: where it starts, the ids on it, those it names as omitted, and where the next one starts. */
export interface ReadPage { offset: number, ids: string[], omitted: string[], next: number | undefined }

/** Where the page of a path starts. */
export const offsetIn = (path: string): number => Number((parseQuery(path.split('?')[1] ?? '').page as { offset?: string } | undefined)?.offset ?? 0)

/**
 * Watches a list being read page by page.
 *
 * @param client - The client it is read with.
 * @returns The client to read it with instead, and what gives its pages. That gives none for a list that was read by id.
 */
export const watchPages = (client: SiteClient): { client: SiteClient, pages: () => ReadPage[] } => {
  let pages: ReadPage[] = []
  const get: SiteClient['get'] = async (path, ...rest) => {
    const answer = await client.get(path, ...rest)
    const { data, links } = Object(answer.body) as Document
    const offset = offsetIn(path)
    // A list that is read again starts over.
    if (!offset) pages = []
    if (answer.status === 200 && Array.isArray(data) && !path.includes('?sort=id')) pages.push({ offset, ids: data.map(({ id }) => id), omitted: omittedOn(answer.body as Document), next: links?.next ? offsetIn(links.next.href) : undefined })
    return answer
  }
  return { client: { ...client, get }, pages: () => pages }
}

/** Why the gaps of a type are not placed. */
class UnplacedError extends Error {}

/** What the start of a page has: how many of its resources, and whether more of the list comes after it. */
interface Start { count: number, more: boolean }
/** Asks for the first places of a page. */
type AskStart = (page: ReadPage, places: number) => Promise<Start>

/** How many places a page has. The last one has no more than it needs, so its end is searched for. */
const placesOn = async (page: ReadPage, ask: AskStart): Promise<number> => {
  if (page.next !== undefined) return page.next - page.offset
  const readable = page.ids.length
  if (readable >= PAGE) return readable
  if (!(await ask(page, Math.max(readable, 1))).more) {
    // A last page after another has a place at least. A list that starts with its last page can also be empty.
    return readable || (page.offset ? 1 : 0)
  }
  let [least, most] = [Math.max(readable, 1), PAGE]
  while (most - least > 1) {
    const middle = (least + most) >> 1
    if ((await ask(page, middle)).more) least = middle
    else most = middle
  }
  return most
}

/** The gaps on a page, by how many of its resources come before them. */
const gapsOn = async (page: ReadPage, ask: AskStart): Promise<Map<number, number>> => {
  const known = new Map<number, number>([[0, 0]])
  const asked: AskStart = async (_, places) => {
    const start = await ask(page, places)
    known.set(places, start.count)
    return start
  }
  const places = await placesOn(page, asked)
  known.set(places, page.ids.length)
  const gaps = new Map<number, number>()
  const search = async (from: number, to: number): Promise<void> => {
    const [before, after] = [known.get(from)!, known.get(to)!]
    const missing = to - from - (after - before)
    if (missing < 0) throw new UnplacedError()
    if (!missing) return
    if (before === after) {
      gaps.set(before, (gaps.get(before) ?? 0) + missing)
      return
    }
    const middle = (from + to) >> 1
    await asked(page, middle)
    await search(from, middle)
    await search(middle, to)
  }
  const points = [...known.keys()].filter((place) => place <= places).sort((a, b) => a - b)
  for (const [index, to] of points.entries()) if (index) await search(points[index - 1]!, to)
  return gaps
}

/** Whether the gaps of a list are to be looked for. One that Drupal names needs no search, and neither does configuration. */
const isSought = ({ options, omissions }: RecordContext, pages: ReadPage[]): boolean => {
  if (!omissions || omissions.named() || options.drupal.jsonapiDebug) return false
  // A release that always names them has none on a last page. Any that leaves out a place without a word has some.
  return omitsQuietly(options.drupal.core) || pages.some(({ offset, ids, next }) => next !== undefined && ids.length < next - offset)
}

/** How many places nobody gets a resource for. */
const missingIn = (after: Record<string, number>): number => Object.values(after).reduce((sum, count) => sum + count, 0)

/** Asks for a part of a list. It gives nothing for an answer that does not come in time. */
type AskPart = (sort: string, offset: number, limit: number) => Promise<SiteAnswer | undefined>

/** Finds the gaps of one list, given the pages it was read in. */
const placeGaps = async (part: AskPart, sort: string, pages: ReadPage[]): Promise<FoundGaps> => {
  let sent = 0
  const ask: AskStart = async ({ offset, ids }, places) => {
    if (sent >= MOST_REQUESTS) throw new UnplacedError()
    sent++
    const answer = await part(sort, offset, places)
    const { data, links } = Object(answer?.body) as Document
    // A list that changed since it was read, or whose order does, has no place to go by. Its end has all that was read.
    if (answer?.status !== 200 || !Array.isArray(data) || data.some(({ id }, index) => id !== ids[index]) || (!links?.next && data.length < ids.length)) throw new UnplacedError()
    return { count: data.length, more: !!links?.next }
  }
  const after: Record<string, number> = {}
  let last = ''
  for (const page of pages) {
    for (const [before, count] of await gapsOn(page, ask)) {
      const id = before ? page.ids[before - 1]! : last
      after[id] = (after[id] ?? 0) + count
    }
    last = page.ids.at(-1) ?? last
  }
  return { order: pages.flatMap(({ ids }) => ids), after }
}

/** The ids of a revision, which every resource of a type with revisions has beside its own. */
const REVISION_KEYS = ['drupal_internal__vid', 'drupal_internal__revision_id']
export const valueAt = ({ attributes }: Resource, key: string): unknown => (attributes as Record<string, unknown> | undefined)?.[key]

/** The attribute that has the numeric id of a type's resources, or nothing where they do not tell which one that is. */
export const idKeyOf = (resources: Resource[]): string | undefined => {
  const keys = Object.keys(resources[0]?.attributes ?? {}).filter((key) => key.startsWith('drupal_internal__') && !REVISION_KEYS.includes(key) && resources.every((resource) => typeof valueAt(resource, key) === 'number'))
  return keys.length === 1 ? keys[0] : undefined
}

/** Reads a list again in the rising order of its id. It gives nothing where Drupal refuses that order. */
const pagesById = async (part: AskPart, key: string, { order }: FoundGaps, places: number): Promise<ReadPage[] | undefined> => {
  const pages: ReadPage[] = []
  let highest = -Infinity
  let offset: number | undefined = 0
  while (offset !== undefined) {
    const answer = await part(`sort=${key}&`, offset, PAGE)
    if (!offset && (answer?.status === 400 || answer?.status === 403)) return undefined
    const { data, links } = Object(answer?.body) as Document
    if (answer?.status !== 200 || !Array.isArray(data)) throw new UnplacedError()
    for (const resource of data) {
      const id = valueAt(resource, key)
      if (typeof id !== 'number' || id <= highest) throw new UnplacedError()
      highest = id
    }
    const next: number | undefined = links?.next ? offsetIn(links.next.href) : undefined
    if (next !== undefined && (next <= offset || next >= places)) throw new UnplacedError()
    pages.push({ offset, ids: data.map(({ id }) => id), omitted: [], next })
    offset = next
  }
  const read = new Set(pages.flatMap(({ ids }) => ids))
  if (read.size !== order.length || !order.every((id) => read.has(id))) throw new UnplacedError()
  return pages
}

/** Finds the gaps of a list in the order of its id, given the ones in its default order. It gives why they are not known instead. */
const placeById = async (part: AskPart, listed: FoundGaps, resources: Resource[]): Promise<FoundGaps | string> => {
  // With nothing to read, both orders have all of their places at the start.
  if (!listed.order.length) return listed
  const key = idKeyOf(resources)
  if (!key) return 'no resource of it shows which number is its id'
  const missing = missingIn(listed.after)
  const pages = await pagesById(part, key, listed, listed.order.length + missing)
  if (!pages) return 'Drupal refuses that order'
  const byId = await placeGaps(part, `sort=${key}&`, pages)
  // The two orders are of the same places, so another number of them means that the list changed.
  if (missingIn(byId.after) !== missing) throw new UnplacedError()
  return byId
}

/**
 * Finds the gaps in the list of a type, as the build reads it, and keeps them with the language. Where it has some, it
 * finds them in the order of the id too, which Drupal cuts into pages in the same way.
 *
 * @param context - The recording.
 * @param reading - The language. What is found is put in it.
 * @param type - The resource type.
 * @param href - Its collection.
 * @param pages - The pages of the list, as it was read.
 */
export const findGaps = async (context: RecordContext, reading: LanguageReading, type: string, href: string, pages: ReadPage[]): Promise<void> => {
  const resources = reading.listed[type]!
  if (!isSought(context, pages) || isConfigType(context, type, resources)) return
  const { client, pathOf, authorized, log } = context
  const { gaps: found } = reading
  const before = found.requests
  const part: AskPart = (sort, offset, limit) => {
    found.requests++
    return getInTime(client, `${pathOf(href)}?${sort}page%5Boffset%5D=${offset}&page%5Blimit%5D=${limit}`, authorized(), [])
  }
  try {
    const listed = await placeGaps(part, '', pages)
    if (missingIn(listed.after)) found.types[type] = { listed, byId: await placeById(part, listed, resources) }
  } catch (err) {
    if (!(err instanceof UnplacedError)) throw err
    // One order without the other would have the mock count the places in some lists and not in others.
    found.unplaced.push(type)
    log(`  ${type}: this reader may not see some of its resources, and their places were not found in ${found.requests - before} requests, so the mock's pages leave them out`)
  }
}

/**
 * The gaps of a list by the resources that stay. The ones after a resource that does not are put after the one before it.
 *
 * @param found - The gaps, as they were found.
 * @param kept - The ids of the resources that stay.
 */
const placed = ({ order, after }: FoundGaps, kept: Set<string>): Record<string, number> => {
  const placed: Record<string, number> = {}
  let last = ''
  for (const id of ['', ...order]) {
    if (kept.has(id)) last = id
    if (after[id]) placed[last] = (placed[last] ?? 0) + after[id]
  }
  return placed
}

/**
 * What a visitor may read of each type, with the gaps of the ones that have any.
 *
 * @param reading - The language, once it is known what is dropped.
 */
export const accessWithGaps = (reading: LanguageReading): Record<string, ListedAccess> => {
  const access: Record<string, ListedAccess> = { ...reading.access }
  for (const [type, { listed, byId }] of Object.entries(reading.gaps.types)) {
    const { forbidden, omitted, phantom } = access[type] ?? {}
    if (forbidden || omitted || phantom) continue
    const kept = new Set((reading.resources[type] ?? []).map(({ id }) => id))
    const gaps = placed(listed, kept)
    // Where no resource stays, all of the places are at the start in any order, so the one by id is known too.
    const gapsById = typeof byId !== 'string' ? placed(byId, kept) : kept.size ? undefined : gaps
    access[type] = { ...access[type], gaps, ...(gapsById ? { gapsById } : {}) }
  }
  return access
}

/** The types whose gaps are in the snapshot: how many places, and why the ones by id are not there, where they are not. */
export const keptGaps = ({ gaps: { types } }: LanguageReading, access: Record<string, ListedAccess>): Array<{ type: string, count: number, lacksById?: string }> => Object.entries(types).flatMap(([type, { byId }]) => {
  const { gaps, gapsById } = access[type] ?? {}
  return gaps ? [{ type, count: missingIn(gaps), ...(typeof byId === 'string' && !gapsById ? { lacksById: byId } : {}) }] : []
})

/** The line that says how many of a run's requests looked for gaps, or none where none did. */
export const gapCount = (languages: RecordContext['languages']): string[] => {
  const total = Object.values(languages).reduce((sum, { gaps }) => sum + gaps.requests, 0)
  return total ? [`Requests for the places of resources that the reader may not see, among the requests above: ${total}.`] : []
}
