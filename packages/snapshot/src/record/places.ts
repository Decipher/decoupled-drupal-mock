/**
 * Where a type's list has the resources that the administrator is refused. It works on ids, and neither reads the site
 * nor writes anything.
 */

import type { Resource } from 'decoupled-drupal-mock'

/** The order of a type, and what is known of the places in it. */
export interface Places {
  /** Every id that has a place, in order. */
  order: string[]
  /** The page of the site's list that each was on, as far as the list still has that order. */
  pageOf: ReadonlyMap<string, number>
  /** The name of each that has one. */
  names: ReadonlyMap<string, string>
  /** The ids whose place no reader's list gave. */
  guessed: Set<string>
}

/** The machine name of a resource of configuration, by which config storage lists its type. */
export const nameOf = ({ attributes }: Resource): string | undefined => {
  const name = Object.entries(attributes ?? {}).find(([key, value]) => key.startsWith('drupal_internal__') && typeof value === 'string')?.[1]
  return name as string | undefined
}

/**
 * The names of a type's resources by their ids. What drush gave for one that nobody reads has its name under Drupal's own
 * key, such as `format` for a text format, which JSON:API calls `drupal_internal__format`.
 */
export const namesOf = (resources: Resource[]): Map<string, string> => {
  const internal = resources.flatMap(({ attributes }) => Object.keys(attributes ?? {})).find((key) => key.startsWith('drupal_internal__') && key !== 'drupal_internal__id')
  const key = internal?.replace('drupal_internal__', '')
  return new Map(resources.flatMap((resource) => {
    const own = key && resource.attributes?.[key]
    const name = nameOf(resource) ?? (typeof own === 'string' ? own : undefined)
    return name === undefined ? [] : [[resource.id, name] as const]
  }))
}

/** Whether a list of ids is in the order of their names. */
export const isByName = (ids: string[], names: ReadonlyMap<string, string>): boolean => ids.every((id, index) => {
  const [before, name] = [index ? names.get(ids[index - 1]!) : '', names.get(id)]
  return before !== undefined && name !== undefined && before <= name
})

/** Puts an id between two places: on its own page where that is known, and there before the first with a later name. */
const insert = ({ order, pageOf, names }: Places, id: string, from: number, to: number): void => {
  const page = pageOf.get(id)
  const isAt = (test: (other: number) => boolean) => (other: string): boolean => page !== undefined && pageOf.has(other) && test(pageOf.get(other)!)
  const least = order.findLastIndex(isAt((other) => other < page!)) + 1
  const most = order.findIndex(isAt((other) => other > page!))
  let [start, end] = [Math.max(from, least), Math.min(to, most < 0 ? order.length : most)]
  // The page was of the administrator's list, and a reader's own list says more.
  if (start > end) [start, end] = [from, Math.max(from, to)]
  const name = names.get(id)
  const later = order.findIndex((other, index) => index >= start && index < end && name !== undefined && (names.get(other) ?? '') > name)
  order.splice(later < 0 ? end : later, 0, id)
}

/**
 * Gives ids the place that they have in a reader's list, between those that have a place already.
 *
 * @param places - The order, which is changed.
 * @param list - What the reader got, in its order.
 * @param wanted - The ids to place. What the list does not have is left.
 */
export const placeByList = (places: Places, list: string[], wanted: ReadonlySet<string>): void => {
  const { order } = places
  const known = new Set(order)
  let from = 0
  for (const [index, id] of list.entries()) {
    if (known.has(id)) from = order.indexOf(id) + 1
    else if (wanted.has(id)) {
      const next = list.slice(index + 1).find((other) => known.has(other))
      insert(places, id, from, next === undefined ? order.length : order.indexOf(next))
      from = order.indexOf(id) + 1
      known.add(id)
    }
  }
}

/** Gives ids that no list has a place by their names. The ones without a name come last, on their page where it is known. */
export const placeByName = (places: Places, ids: string[]): void => {
  const { names, guessed } = places
  const nameIn = (id: string): string => names.get(id) ?? ''
  const [named, bare] = [ids.filter((id) => names.has(id)), ids.filter((id) => !names.has(id))]
  for (const id of [...named.sort((a, b) => nameIn(a) < nameIn(b) ? -1 : 1), ...bare]) {
    insert(places, id, 0, places.order.length)
    guessed.add(id)
  }
}

/** Puts resources in the order of their places. */
export const inPlace = (resources: Resource[], { order }: Places): Resource[] => {
  const places = new Map(order.map((id, index) => [id, index]))
  const placeOf = ({ id }: Resource): number => places.get(id) ?? order.length
  return [...resources].sort((a, b) => placeOf(a) - placeOf(b))
}
