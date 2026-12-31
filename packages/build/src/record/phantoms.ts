/**
 * The resources that Drupal names and refuses the build's own reader, which are called phantoms. Each has a place among
 * the resources of its type. One that a visitor or an account reads has the copy that Drupal gave that reader.
 */

import type { Resource } from 'decoupled-drupal-mock'
import type { LanguageReading, RecordContext } from './context.ts'
import { excluded, idOf } from './exclude.ts'
import { inPlace, placeByList } from './places.ts'
import type { Places } from './places.ts'

/** The file of a type's resources in a language. */
export const resourcesFile = (langcode: string, type: string): string => `resources/${langcode}/${type}.json.gz`

/**
 * Places among the resources of a type the ones that Drupal omitted for the build's own reader. With its data in the dump
 * one filters and sorts as Drupal's does, and is served only to a reader whose access names it.
 *
 * @param context - The recording.
 * @param type - The resource type.
 * @param ids - The phantoms.
 * @param full - The resources, which the phantoms are put after.
 * @param copies - The ones a visitor got. The site itself is asked for the rest, as it can only give what JSON:API does not.
 */
export const placePhantoms = async ({ options, log, omissions, hasToken }: RecordContext, type: string, ids: string[], full: Resource[], copies?: ReadonlyMap<string, Resource>): Promise<void> => {
  let bare = 0
  for (const id of ids) {
    const copy = copies?.get(id)
    if (copy) {
      full.push(copy)
      continue
    }
    const attributes = await options.phantomData?.(type, id)
    // Without its data it still takes its place, and answers 403 by its id.
    full.push({ type, id, ...(attributes ? { attributes } : {}) })
    if (attributes) continue
    bare++
    // Nothing is dropped yet when a snapshot is read, and this can be a draft. So `record` only gives their number.
    if (!omissions) log(`  ${type}: ${id} is omitted for every user and has no data, so no filter finds it`)
  }
  if (omissions && bare) log(`  ${type}: ${bare} omitted for ${hasToken ? 'every user' : 'this reader'}, and without data, so no filter finds ${bare === 1 ? 'it' : 'them'}`)
}

/**
 * Takes a visitor's copies of the phantoms of a type, once the visitor's list is read.
 *
 * @param context - The recording. What it excludes is known by these copies alone.
 * @param reading - The language. The copies are put in it.
 * @param href - The type's collection.
 * @param seen - What the visitor got.
 * @returns The phantoms that stay, by their ids.
 */
export const takeCopies = ({ exclusion }: RecordContext, reading: LanguageReading, href: string, seen: Resource[]): string[] => {
  const phantoms = reading.phantom[href]!
  const copies = seen.filter(({ id }) => phantoms.has(id))
  for (const copy of copies.filter((resource) => excluded(resource, exclusion))) {
    exclusion.ids.add(idOf(copy))
    phantoms.delete(copy.id)
  }
  reading.copies[href] = new Map(copies.filter(({ id }) => phantoms.has(id)).map((copy) => [copy.id, copy]))
  return [...phantoms]
}

/** Moves ids that no list gave a place before to the one that a reader's list gives them. */
const placedAs = (places: Places, seen: Resource[], found: ReadonlySet<string>): Places => {
  places.order = places.order.filter((id) => !found.has(id))
  placeByList(places, seen.map(({ id }) => id), found)
  return places
}

/**
 * Takes an account's copies of the phantoms that no reader before it got, and writes the type again where there are any.
 *
 * @param context - The recording.
 * @param reading - The language.
 * @param type - The resource type.
 * @param href - Its collection.
 * @param seen - What the account got.
 */
export const takeAccountCopies = ({ snapshot, log, exclusion }: RecordContext, reading: LanguageReading, type: string, href: string, seen: Resource[]): void => {
  const copies = reading.copies[href] ??= new Map()
  const found = seen.filter((resource) => reading.phantom[href]?.has(resource.id) && !copies.has(resource.id) && !excluded(resource, exclusion))
  if (!found.length) return
  for (const copy of found) copies.set(copy.id, copy)
  // What was given to be written must not change.
  const list = inPlace(reading.listed[type]!.map((resource) => copies.get(resource.id) ?? resource), placedAs(reading.places[type]!, seen, new Set(found.map(({ id }) => id))))
  reading.listed[type] = reading.resources[type] = list
  snapshot.write(resourcesFile(reading.langcode, type), list)
  log(`  ${type}: ${found.length} that a visitor and the administrator are refused, as an account reads ${found.length === 1 ? 'it' : 'them'}`)
}
