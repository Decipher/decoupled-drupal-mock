/**
 * Settles the order of a type of configuration. Drupal lists the configuration a request has already loaded first, and a
 * request that finds some of it in a cache can load it in another order than the next one does. The recording is to have
 * the order the site goes on giving. This reads a list again and moves its resources. It writes nothing.
 */

import type { Document, Resource } from 'decoupled-drupal-mock'
import type { SiteAnswer } from '../site/client.ts'
import type { LanguageReading, RecordContext } from './context.ts'
import { isConfigType } from './hidden-fields.ts'
import { getInTime } from './pages.ts'

/** The sizes of the pages it is read again with. Each makes a URL of its own, which no cache has an answer for. */
const SIZES = [49, 48]

/** The ids on a page, or nothing for an answer that is no list. */
const idsOn = (answer: SiteAnswer | undefined): string[] | undefined => {
  const { data } = Object(answer?.body) as Document
  return answer?.status === 200 && Array.isArray(data) ? data.map(({ id }) => id) : undefined
}

/** Whether a list starts with some ids, in their order. */
const startsWith = (list: string[], ids: string[]): boolean => ids.every((id, index) => id === list[index])

/** Reads a list again as the build, page by page. It gives nothing for one that fails or has other resources than before. */
const readAgain = async ({ client, pathOf, authorized }: RecordContext, href: string, size: number, ids: string[]): Promise<string[] | undefined> => {
  const found: string[] = []
  while (found.length < ids.length) {
    const page = idsOn(await getInTime(client, `${pathOf(href)}?page%5Boffset%5D=${found.length}&page%5Blimit%5D=${size}`, authorized(), []))
    if (!page?.length) return undefined
    found.push(...page)
  }
  const known = new Set(ids)
  return found.length === ids.length && new Set(found).size === ids.length && found.every((id) => known.has(id)) ? found : undefined
}

/**
 * Reads a type of configuration again until two reads in a row agree, and puts its resources in that order. A type that
 * goes on changing keeps the order of its last read.
 *
 * @param context - The recording.
 * @param reading - The language, with what a visitor may read of the type.
 * @param type - The resource type.
 * @param href - Its collection.
 * @param ids - The ids of the first read, in its order.
 * @param full - The resources to put in order. The ones without a place in the list stay after it.
 * @param second - The first page as a visitor got it next, which is the second read where a visitor may read them all.
 */
export const settleOrder = async (context: RecordContext, reading: LanguageReading, type: string, href: string, ids: string[], full: Resource[], second: SiteAnswer): Promise<void> => {
  const page = idsOn(second)
  // A type that refuses an offset was read in the order of its ids.
  if (ids.length < 2 || !page || !isConfigType(context, type, full)) return
  const { visible, forbidden } = reading.access[type] ?? {}
  const asVisitor = !context.hasToken || (!visible && !forbidden)
  if (asVisitor && startsWith(ids, page)) return
  let order = ids
  /** Whether a read agrees with the one before it. */
  let agrees = (found: string[]): boolean => startsWith(found, ids) || (asVisitor && startsWith(found, page))
  let settled = false
  for (const size of SIZES) {
    const found = await readAgain(context, href, size, ids)
    if (!found) {
      context.log(`  ${type}: Drupal gave it in another order, and it could not be read again, so the first one is kept`)
      return
    }
    order = found
    settled = agrees(found)
    if (settled) break
    agrees = (next) => startsWith(next, found)
  }
  if (settled && startsWith(order, ids)) return
  const places = new Map(order.map((id, index) => [id, index]))
  const placeOf = ({ id }: Resource): number => places.get(id) ?? order.length
  full.sort((a, b) => placeOf(a) - placeOf(b))
  context.log(settled ? `  ${type}: Drupal gave it in another order when it was read again, and the later one is kept` : `  ${type}: Drupal gives it in another order at each read, so a page of the mock can differ from the site's`)
}
