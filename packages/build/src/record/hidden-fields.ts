/**
 * What Drupal answers each reader who filters or sorts by a field they cannot see. A visitor sees no `mail` on a user, and
 * Drupal still answers a filter on it: with a refusal, or with a list. It asks with made-up values and keeps only what kind
 * of answer came back, never a resource of it.
 */

import type { Document, Resource, TypeFilters } from 'decoupled-drupal-mock'
import { fieldNames, isNotNull } from './access.ts'
import { baseFieldsOf } from './base-fields.ts'
import type { FieldKind } from './base-fields.ts'
import type { LanguageReading, RecordContext } from './context.ts'
import type { SparedType } from './failing-probes.ts'
import { filterBy, specifiersIn } from './filters.ts'
import type { Answer } from './filters.ts'

/** What Drupal answers a filter or a sort. */
export interface Outcome {
  /**
   * - `refused`: a 403, with Drupal's words in `detail`.
   * - `missing`: a 400 that says the field does not exist.
   * - `failed`: a 500, with Drupal's words in `detail`.
   * - `empty`: a 200 with no resource, even when asked for every one that has a value.
   * - `allowed`: a 200 with resources, when asked for every one that has a value.
   */
  state: 'refused' | 'missing' | 'failed' | 'empty' | 'allowed'
  detail?: string
}

/** What Drupal answers a filter, and a sort by the same path where the filter is answered with a list. */
export interface FilterOutcome extends Outcome { sort?: Outcome }

/** A field a filter may not end at, with what it must end with. `below` is what the one path that was asked answers. */
export interface IncompleteField { state: 'incomplete', specifiers: string[], below?: FilterOutcome & { path: string } }

/** Who asked. */
export type Reader = 'visitor' | 'administrator'

/** What each reader was answered, by resource type, reader and field. */
export type HiddenFields = Record<string, Partial<Record<Reader, Record<string, FilterOutcome | IncompleteField>>>>

/** The key of `filters.json.gz` these are under. Every other key there is a resource type, which always has a `--`. */
export const HIDDEN_FIELDS = 'hiddenFields'

/** What the probe learned, and how many requests it took of each reader. */
export interface HiddenReading { types: HiddenFields, requests: Partial<Record<Reader, number>> }

/** Whether a type is configuration, as the probe of its filters told in the default language. Nothing for a type that was not asked about, or whose probe failed. */
export const configOf = ({ languages, options }: Pick<RecordContext, 'languages' | 'options'>, type: string): boolean | undefined => {
  const { filters = {}, unsure } = languages[options.defaultLanguage] ?? {}
  return unsure?.has(type) || !filters[type] ? undefined : !!filters[type].config
}

/** Whether a resource looks like configuration. What configuration has and content seldom has is its dependencies. */
export const looksConfig = ({ attributes }: Resource): boolean => Object.hasOwn(attributes ?? {}, 'dependencies')

/** Whether a type is configuration: as its filters told, or by its dependencies where they told nothing. */
export const isConfigType = (context: RecordContext, type: string, resources: Resource[]): boolean => configOf(context, type) ?? resources.some(looksConfig)

/** Values no site is asked for by. A field whose type is unknown is judged by what the other reader saw in it. */
const MADE_UP: Record<FieldKind, string> = { number: '0', text: 'decoupled_drupal_mock' }

/** Whether a value another reader saw is kept as a number. JSON:API writes a time as a date. */
const kindOf = (value: unknown): FieldKind => (typeof value === 'number' || typeof value === 'boolean' || (typeof value === 'string' && /^\d{4}-\d\d-\d\dT/.test(value)) ? 'number' : 'text')

/** The state of an answer, or nothing for one this does not know. A list tells by its length, and is dropped. */
const outcomeOf = ({ status, detail, count }: Answer): Outcome | undefined => {
  if (status === 403) return { state: 'refused', detail }
  if (status >= 500) return { state: 'failed', detail }
  if (status === 400 && detail.endsWith('does not exist.')) return { state: 'missing' }
  return status === 200 && count !== undefined ? { state: count ? 'allowed' : 'empty' } : undefined
}

type Ask = (query: string) => Promise<Answer>

/** Asks for every resource with a value at a path, then for the list sorted by it where that can answer otherwise. */
const askWidely = async (ask: Ask, path: string, sortable: boolean): Promise<FilterOutcome | undefined> => {
  const found = outcomeOf(await ask(isNotNull(path)))
  // A refusal or a failure comes from the path, which a sort resolves the same way.
  if (!sortable || (found?.state !== 'empty' && found?.state !== 'allowed')) return found
  const sort = outcomeOf(await ask(`sort=${encodeURIComponent(path)}`))
  return { ...found, ...(sort ? { sort } : {}) }
}

/** Asks for one field: a filter with a made-up value, then a wide one and a sort where the first did not settle it. */
const probeField = async (ask: Ask, field: string, exact: Answer, spared: SparedType): Promise<FilterOutcome | IncompleteField | undefined> => {
  const specifiers = specifiersIn(exact)
  if (specifiers) {
    // A relationship may be asked for whether it has a value as it is. Another field needs one of its properties.
    const specifier = specifiers.includes('id') ? undefined : specifiers[0]!
    const path = specifier ? `${field}.${specifier}` : field
    const given = { field, specifier, specifiers }
    const told = spared.foretold(given)
    const below = !told ? await askWidely(ask, path, path !== field) : told.detail === undefined ? undefined : { state: 'failed' as const, detail: told.detail }
    if (!told && below?.state === 'failed') spared.failed(given, below.detail ?? '')
    return { state: 'incomplete', specifiers, ...(below ? { below: { path, ...below } } : {}) }
  }
  if (exact.status !== 200) return outcomeOf(exact)
  // The filter was let through, so a wide one that fails is a fault of its own and says nothing of the field.
  const wide = await askWidely(ask, field, true)
  return wide?.state === 'empty' || wide?.state === 'allowed' ? wide : undefined
}

/** The fields a visitor does not see of the ones the administrator does. */
const hiddenFromVisitor = ({ access }: LanguageReading, type: string, seen: Set<string>): Set<string> => {
  const { visible, hidden = [] } = access[type] ?? {}
  // One who reads no resource of it sees none of its fields.
  return visible && !visible.length ? seen : new Set(hidden)
}

/**
 * Probes a type, once for each reader who may list it.
 *
 * @param context - The recording.
 * @param reading - The language, with what a visitor may read of the type. What is learned is put in it.
 * @param type - The resource type.
 * @param href - Its collection.
 * @param full - What the build read of it.
 * @param asked - What a visitor was already answered a filter on each field, so that no URL is asked for twice.
 * @param spared - What is known of the filters that the site fails at.
 */
export const probeHidden = async (context: RecordContext, reading: LanguageReading, type: string, href: string, full: Resource[], asked: Map<string, Answer>, spared: SparedType): Promise<void> => {
  const { client, pathOf, hasToken, authorized, log } = context
  const seen = fieldNames(full)
  const base = baseFieldsOf(type)
  const kinds = new Map(base)
  for (const { attributes } of full) for (const [name, value] of Object.entries(attributes || {})) if (!base.has(name) && value !== null) kinds.set(name, kindOf(value))
  const readers: Array<[Reader, string[]]> = []
  const unseen = [...base.keys()].filter((name) => !seen.has(name))
  if (!reading.access[type]?.forbidden) readers.push(['visitor', [...(hasToken ? hiddenFromVisitor(reading, type, seen) : []), ...unseen]])
  if (hasToken) readers.push(['administrator', unseen])
  const { types, requests } = reading.hidden
  for (const [reader, fields] of readers) {
    const ask: Ask = async (query) => {
      requests[reader] = (requests[reader] ?? 0) + 1
      const { status, body } = await client.get(`${pathOf(href)}?${query}`, reader === 'visitor' ? {} : authorized(), [], { probe: true })
      const { errors, data } = Object(body) as Document
      return { status, detail: String(errors?.[0]?.detail ?? ''), ...(Array.isArray(data) ? { count: data.length } : {}) }
    }
    for (const field of fields) {
      const known = reader === 'visitor' ? asked.get(field) : undefined
      const told = known ? undefined : spared.foretold({ field })
      // Nothing is known of what the site would say.
      if (told && told.detail === undefined) continue
      const exact = known ?? (told ? { status: 500, detail: told.detail! } : await ask(filterBy(field, MADE_UP[kinds.get(field) ?? 'text'])))
      if (!known && !told && exact.status >= 500) spared.failed({ field }, exact.detail)
      const found = await probeField(ask, field, exact, spared)
      if (found) ((types[type] ??= {})[reader] ??= {})[field] = found
      else log(`  ${type}: a filter by ${field} was answered to the ${reader} in a way the recording has no word for, so nothing is recorded`)
    }
  }
}

/** The line that says how many of a run's requests were probes, or none where nothing was probed. */
export const probeCount = (languages: RecordContext['languages'], defaultLanguage: string): string[] => {
  const { types = {}, requests = {} } = languages[defaultLanguage]?.hidden ?? {}
  const total = Object.values(requests).reduce((sum, count) => sum + count, 0)
  const each = Object.entries(requests).map(([reader, count]) => `${count} as the ${reader}`).join(', ')
  return total ? [`Probes of fields a reader cannot see, among the requests above: ${total} (${each}), with answers for ${Object.keys(types).length} types.`] : []
}

/** The line that names the fields the recording knows too little of, or none. */
export const matchingFields = ({ types }: HiddenReading): string[] => {
  const matching = Object.entries(types).flatMap(([type, by]) => Object.entries(by).flatMap(([reader, fields]) => Object.entries(fields).filter(([, found]) => (found.state === 'incomplete' ? found.below?.state : found.state) === 'allowed').map(([field]) => `${type} ${field} (${reader})`)))
  return matching.length ? [`  A filter by these finds resources, and the recording cannot say which: ${matching.join(', ')}`] : []
}

/** What `filters.json.gz` holds: the types, and what was learned of hidden fields under a key of its own. */
export const filtersFile = ({ filters, hidden: { types } }: LanguageReading): Record<string, TypeFilters | HiddenFields> => ({ ...filters, ...(Object.keys(types).length ? { [HIDDEN_FIELDS]: types } : {}) })
