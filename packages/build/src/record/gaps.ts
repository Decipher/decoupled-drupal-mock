/**
 * Finds where a list has places that no reader gets a resource for. Drupal cuts a list of content into pages first and
 * then leaves out what the reader may not see. With `jsonapi.debug` off it does not say so, and a page is only shorter.
 * This asks for parts of such a page until it is known after which resource each gap comes. It keeps no resource.
 */

import type { Access, Document } from 'decoupled-drupal-mock'
import { parseQuery } from 'decoupled-drupal-mock'
import type { SiteClient } from '../site/client.ts'
import type { LanguageReading, RecordContext } from './context.ts'
import { isConfigType } from './hidden-fields.ts'
import { namesOnlyInDebug } from './omissions.ts'
import { getInTime } from './pages.ts'

/** What a visitor may read of a type, with the gaps in its list. The engine's own type has no word for them yet. */
export interface ListedAccess extends Access {
  /**
   * How many resources the reader may not see come directly after each one they do, by its id. The ones at the start of
   * the list are under an empty key.
   */
  gaps?: Record<string, number>
}

/** The gaps of one list: every id of it in its order, and the gaps after each. */
export interface FoundGaps { order: string[], after: Record<string, number> }

/** What the search found in one language. */
export interface GapReading {
  types: Record<string, FoundGaps>
  /** The types whose gaps could not be placed. */
  unplaced: string[]
  requests: number
}

/** The most resources Drupal puts on a page. */
const PAGE = 50
/** The most requests for the gaps of one type in one language. A list with more gaps than that takes is recorded without any. */
export const MOST_REQUESTS = 200

/** A page of a list as it was read: where it starts, the ids on it, and where the next one starts. */
interface ReadPage { offset: number, ids: string[], next: number | undefined }

const offsetIn = (path: string): number => Number((parseQuery(path.split('?')[1] ?? '').page as { offset?: string } | undefined)?.offset ?? 0)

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
    if (answer.status === 200 && Array.isArray(data) && !path.includes('?sort=id')) pages.push({ offset, ids: data.map(({ id }) => id), next: links?.next ? offsetIn(links.next.href) : undefined })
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
  return namesOnlyInDebug(options.drupal.core) || pages.some(({ offset, ids, next }) => next !== undefined && ids.length < next - offset)
}

/**
 * Finds the gaps in the list of a type, as the build reads it, and keeps them with the language.
 *
 * @param context - The recording.
 * @param reading - The language. What is found is put in it.
 * @param type - The resource type.
 * @param href - Its collection.
 * @param pages - The pages of the list, as it was read.
 */
export const findGaps = async (context: RecordContext, reading: LanguageReading, type: string, href: string, pages: ReadPage[]): Promise<void> => {
  if (!isSought(context, pages) || isConfigType(context, type, reading.listed[type]!)) return
  const { client, pathOf, authorized, log } = context
  const { gaps: found } = reading
  let sent = 0
  const ask: AskStart = async ({ offset, ids }, places) => {
    if (sent >= MOST_REQUESTS) throw new UnplacedError()
    sent++
    found.requests++
    const answer = await getInTime(client, `${pathOf(href)}?page%5Boffset%5D=${offset}&page%5Blimit%5D=${places}`, authorized(), [])
    const { data, links } = Object(answer?.body) as Document
    // A list that changed since it was read, or whose order does, has no place to go by.
    if (answer?.status !== 200 || !Array.isArray(data) || data.some(({ id }, index) => id !== ids[index])) throw new UnplacedError()
    return { count: data.length, more: !!links?.next }
  }
  const after: Record<string, number> = {}
  let last = ''
  try {
    for (const page of pages) {
      for (const [before, count] of await gapsOn(page, ask)) {
        const id = before ? page.ids[before - 1]! : last
        after[id] = (after[id] ?? 0) + count
      }
      last = page.ids.at(-1) ?? last
    }
  } catch (err) {
    if (!(err instanceof UnplacedError)) throw err
    found.unplaced.push(type)
    log(`  ${type}: this reader may not see some of its resources, and their places were not found in ${sent} requests, so the mock's pages leave them out`)
    return
  }
  const count = Object.values(after).reduce((sum, one) => sum + one, 0)
  if (!count) return
  found.types[type] = { order: pages.flatMap(({ ids }) => ids), after }
  log(`  ${type}: ${count} of its resources may not be seen by this reader, and their places are kept`)
}

/**
 * The gaps of a type by the resources that stay. The ones after a resource that does not are put after the one before it.
 *
 * @param reading - The language, once it is known what is dropped.
 * @param type - The resource type.
 */
const placed = ({ resources, gaps }: LanguageReading, type: string): Record<string, number> => {
  const { order, after } = gaps.types[type]!
  const kept = new Set((resources[type] ?? []).map(({ id }) => id))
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
  for (const type of Object.keys(reading.gaps.types)) {
    const { forbidden, omitted, phantom } = access[type] ?? {}
    if (!forbidden && !omitted && !phantom) access[type] = { ...access[type], gaps: placed(reading, type) }
  }
  return access
}

/** The line that says how many of a run's requests looked for gaps, or none where none did. */
export const gapCount = (languages: RecordContext['languages']): string[] => {
  const total = Object.values(languages).reduce((sum, { gaps }) => sum + gaps.requests, 0)
  return total ? [`Requests for the places of resources that the reader may not see, among the requests above: ${total}.`] : []
}
