/**
 * What leads to a resource past a limit, which was not read. An answer with one is left out of the recording, as the mock
 * does not have it. It sends no request.
 */

import type { Document, Recorded, Resource, ResourceIdentifier } from 'decoupled-drupal-mock'
import { parseQuery } from 'decoupled-drupal-mock'
import { eachResource, isAboutDropped, isFields } from '../sanitize/document.ts'
import { omissionsOf } from '../sanitize/omissions.ts'
import { askedTypes, heldDropped, judgeQuery, placeOf, REASONS, relationsOf } from '../sanitize/requests.ts'
import type { Place } from '../sanitize/requests.ts'
import type { LanguageReading, RecordContext } from './context.ts'
import { collectionsOf, resourceAt } from './omissions.ts'

/** How many answers were left out, as they have resources past a limit. */
export interface PastLimits { routes: number, requests: number }

type IsPast = (target: ResourceIdentifier) => boolean

const isCutIn = (readings: LanguageReading[]) => (type: string): boolean => readings.some(({ limited }) => Object.hasOwn(limited, type))

/** Whether a type was limited and a resource of it was not read, in any of some languages. */
const isPastIn = (readings: LanguageReading[]): IsPast => {
  const isCut = isCutIn(readings)
  return ({ type, id }) => isCut(type) && !readings.some(({ limited, listed }) => limited[type]?.ids.has(id) ?? listed[type]?.some((resource) => resource.id === id))
}

const hasPast = (body: unknown, isPast: IsPast): boolean => {
  let held = isAboutDropped(body, isPast)
  eachResource(body, (resource) => { held ||= isPast(resource) })
  return held
}

/** Whether an answer that is recorded whole has a resource past a limit, or is about one. It can be in any language. */
export const holdsPast = ({ languages }: Pick<RecordContext, 'languages'>, { body }: Pick<Recorded, 'body'>): boolean => hasPast(body, isPastIn(Object.values(languages)))

/** Takes the routes with a resource past a limit out of what was recorded. */
export const leaveOutRoutes = (context: RecordContext): void => {
  const { recorded, pastLimits, log } = context
  for (const [key, answer] of Object.entries(recorded)) {
    if (!holdsPast(context, answer)) continue
    delete recorded[key]
    pastLimits.routes++
  }
  if (pastLimits.routes) log(`Recorded routes left out, as their answers have resources past a limit: ${pastLimits.routes}`)
}

/** Whether a list without a sort has its resources in another order than the snapshot. */
const isOtherOrder = ({ data }: Document, resources: Resource[] = []): boolean => {
  const places = [data ?? []].flat().map(({ id }) => resources.findIndex((resource) => resource.id === id))
  return places.some((place, index) => index > 0 && place < places[index - 1]!)
}

/**
 * Makes what tells whether a recorded request goes by resources past a limit, so that the mock cannot answer it as the site did.
 *
 * @param context - The recording, once every type and route is read.
 * @returns A function of a request and its answer.
 */
export const requestLimits = (context: RecordContext): ((request: string, answer: Recorded) => boolean) => {
  const { languages, options, recorded } = context
  const readings: LanguageReading[] = Object.values(languages)
  if (!readings.some(({ limited }) => Object.keys(limited).length)) return () => false
  const at = resourceAt(context)
  const collections = collectionsOf(context)
  const relations = relationsOf(readings.flatMap(({ resources }) => Object.values(resources).flat()))
  /** Whether a list of a limited type is a page of more than the snapshot has, or is in an order it does not know. */
  const isOtherList = (lang: string, type: string, search: string, { status, body }: Recorded): boolean => {
    if (status !== 200 || !isFields(body)) return false
    const { page, sort } = parseQuery(search) as { page?: { offset?: string }, sort?: unknown }
    return !!(body as Document).links?.next || Number(page?.offset ?? 0) > 0 || (sort === undefined && isOtherOrder(body, readings.find((reading) => reading.lang === lang)!.resources[type]))
  }
  /**
   * The languages an answer can be from. Below a collection the mock looks in the one of the path, and then in the default
   * one. Any other answer is recorded whole, and can lead to any of them.
   */
  const searched = (place: Place | undefined): LanguageReading[] => place ? readings.filter(({ lang, langcode }) => lang === place.lang || langcode === options.defaultLanguage) : readings
  return (request, answer) => {
    const [pathname, search = ''] = request.split('?') as [string, string?]
    const { body, status } = answer
    const place = placeOf(pathname, collections)
    const [isCut, isPast] = [isCutIn(searched(place)), isPastIn(searched(place))]
    if (place?.id !== undefined && isPast({ type: place.type, id: place.id })) return status !== 404
    if (place && place.id === undefined && isCut(place.type) && isOtherList(place.lang, place.type, search, answer)) return true
    // The router was not asked for a path past a limit, and a refusal does not say what it is about.
    if (status === 403 && /\/(router\/translate-path|canvas\/content-api)$/.test(pathname) && !recorded[`GET ${request}`]) return true
    const rules = { relations, emptied: new Set<string>(), replaced: new Map<string, Set<string>>(), isSkipped: isCut }
    return hasPast(body, isPast) || heldDropped(body, isPast, isCut) || omissionsOf(body).some((href) => isPast(at(href) ?? { type: '', id: '' }))
      || judgeQuery(search, askedTypes(pathname, body, collections, relations), rules) !== undefined
  }
}

/** The lines on the requests that were left out of a recording that is not sanitized. A sanitized one counts them by reason. */
export const pastLines = ({ pastLimits: { requests }, sanitizer }: Pick<RecordContext, 'pastLimits' | 'sanitizer'>): string[] => requests && !sanitizer ? [`Recorded requests left out: ${requests}`, `  ${requests}: ${REASONS.limited}`] : []

/** An internal path that ends in an id, such as `/node/1` or `/taxonomy/term/1`. */
const SYSTEM_PATH = /^\/(.+)\/(\d+)$/

/** Whether an alias is for content of a limited type that was not read. Its path has the entity type or the end of its name. */
const isAliasPast = ({ limited, listed }: LanguageReading, alias: Resource): boolean => {
  const { path = '', alias: name } = (alias.attributes ?? {}) as { path?: string, alias?: string }
  const [, segments, id] = SYSTEM_PATH.exec(path) ?? []
  const named = segments?.replaceAll('/', '_')
  const entity = Object.keys(limited).map((type) => type.split('--')[0]!).find((one) => one === named || one.endsWith(`_${named}`))
  if (!entity) return false
  // One can hide its id, as Commerce API does a product's, and still have its alias.
  const isOf = ({ attributes = {} }: Resource): boolean => (attributes.path as { alias?: string } | undefined)?.alias === name || Object.entries(attributes).some(([key, value]) => /^drupal_internal__(?!vid$|revision_id$)/.test(key) && String(value) === id)
  return !Object.entries(listed).some(([type, resources]) => type.split('--')[0] === entity && resources.some(isOf))
}

/** The resources of a language that the router is asked for, without the aliases of what is past a limit. */
export const withoutPastAliases = (reading: LanguageReading): LanguageReading['resources'] => {
  const { resources, limited } = reading
  const aliases = resources['path_alias--path_alias']
  return aliases && Object.keys(limited).length ? { ...resources, 'path_alias--path_alias': aliases.filter((alias) => !isAliasPast(reading, alias)) } : resources
}
