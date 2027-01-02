/**
 * What the recorded requests tell of a resource that Drupal names and gives to nobody. Drupal names one in a filtered
 * list only when the filter matched it, so it has the values that were filtered by. It sends nothing. What it learns goes
 * into the snapshot before that is sanitized, so the rules for any other value hold for it.
 */

import type { Recorded, Resource } from 'decoupled-drupal-mock'
import { parseFilter, parseQuery } from 'decoupled-drupal-mock'
import { unreadPhantoms } from '../phantom.ts'
import { isFields } from '../sanitize/document.ts'
import type { Fields } from '../sanitize/document.ts'
import { omissionsOf } from '../sanitize/omissions.ts'
import type { LanguageReading, RecordContext } from './context.ts'
import { collectionsOf, resourceAt } from './omissions.ts'

/** What was learned: the attributes of each resource by its id, by the file of its type. */
export type LearnedValues = ReadonlyMap<string, ReadonlyMap<string, Fields>>

interface Equality { path: string[], value: string }

const fileOf = (langcode: string, type: string): string => `resources/${langcode}/${type}.json.gz`

/** The conditions of a query that every resource it matches meets by one value: `=`, in the root group or in groups of AND alone. */
const equalitiesOf = (query: Fields): Equality[] => {
  try {
    const { conditions, groups } = parseFilter(query.filter)
    const holds = (name: string, inside: string[] = []): boolean => {
      if (name === '@root') return true
      const group = groups[name]
      return group?.conjunction === 'AND' && !inside.includes(name) && holds(group.memberOf, [...inside, name])
    }
    return Object.values(conditions).flatMap(({ path, operator, value, memberOf }) => operator === '=' && typeof value === 'string' && holds(memberOf) ? [{ path: path.split('.'), value }] : [])
  } catch {
    return []
  }
}

/** The values at a path of a value, in lists too. */
const valuesAt = (value: unknown, path: string[]): unknown[] => {
  if (Array.isArray(value)) return value.flatMap((item) => valuesAt(item, path))
  const [name, ...rest] = path
  if (name === undefined) return value === null ? [] : [value]
  return isFields(value) && Object.hasOwn(value, name) ? valuesAt(value[name], rest) : []
}

/** A value of a query string in the type that the readable resources have there. Drupal takes any but `0` and nothing for true. */
const typedAs = (value: string, [sample]: unknown[]): string | number | boolean => {
  if (typeof sample === 'boolean') return value !== '' && value !== '0'
  return typeof sample === 'number' && value !== '' && Number.isFinite(Number(value)) ? Number(value) : value
}

/** Whether a path is to an attribute, as far as the readable resources tell. They have to show one that has properties. */
const isAttribute = ([field, ...rest]: string[], readable: Resource[]): boolean => {
  if (!field || field === 'id' || rest.some((name) => /^(\d+|\*)$/.test(name)) || readable.some(({ relationships }) => Object.hasOwn(relationships ?? {}, field))) return false
  return !rest.length || readable.some(({ attributes }) => isFields(attributes?.[field]) || Array.isArray(attributes?.[field]))
}

/** Puts a value at a path. A second one that differs stands beside the first, as in a field with several values. */
const put = (fields: Fields, [name, ...rest]: string[], value: unknown): void => {
  const known = fields[name!]
  const all: unknown[] = Array.isArray(known) ? known : [known]
  if (rest.length) put((fields[name!] = isFields(known) ? known : {}), rest, value)
  else if (known === undefined) fields[name!] = value
  else if (!all.includes(value)) fields[name!] = [...all, value]
}

/** The recorded answers a filter can be read from: the routes, and the lines of the requests file. */
const answersOf = ({ recorded, snapshot }: RecordContext): Array<Recorded & { request: string }> => {
  const answers = Object.entries(recorded).map(([key, answer]) => ({ ...answer, request: key.replace(/^GET /, '') }))
  snapshot.revise((file, body) => {
    if (file === 'reads.json.gz') answers.push(...body as typeof answers)
    return body
  })
  return answers
}

/** The type a path lists, and the language it is listed in. The default language answers without its prefix too. */
const listedAt = ({ languages, pathOf, options }: RecordContext): (pathname: string) => { type: string, reading: LanguageReading } | undefined => {
  const lists = new Map<string, { type: string, reading: LanguageReading }>()
  for (const reading of Object.values(languages)) {
    for (const { lang, paths } of collectionsOf({ languages: { [reading.langcode]: reading }, options, pathOf })) {
      for (const [type, path] of Object.entries(paths)) {
        lists.set(path, { type, reading })
        if (lang && reading.langcode === options.defaultLanguage) lists.set(path.slice(lang.length), { type, reading })
      }
    }
  }
  return (pathname) => lists.get(pathname)
}

/** Passes the attributes of each resource that something was learned of through a function, in the files that have them. */
const changeAttributes = ({ snapshot }: RecordContext, learned: LearnedValues, change: (values: Fields, resource: Resource) => Fields): void => snapshot.revise((file, body) => {
  const found = learned.get(file)
  return found ? (body as Resource[]).map((resource) => {
    const values = found.get(resource.id)
    if (!values) return resource
    const { attributes: _, ...rest } = resource
    const attributes = change(values, resource)
    return Object.keys(attributes).length ? { ...rest, attributes } : rest
  }) : body
})

/**
 * Learns the values of the resources that Drupal names and nobody reads, and puts them in the snapshot.
 *
 * @param context - The recording, once every request is recorded and before it is sanitized.
 * @returns What was learned, for `keepUnchanged`.
 */
export const learnValues = (context: RecordContext): LearnedValues => {
  const learned = new Map<string, Map<string, Fields>>()
  const listed = listedAt(context)
  const at = resourceAt(context)
  for (const { request, status, body } of answersOf(context)) {
    const [pathname, search = ''] = request.split('?') as [string, string?]
    const { type, reading } = listed(pathname) ?? {}
    const query = parseQuery(search)
    // What is included has its omissions named beside the list's, and no filter matched those.
    if (status !== 200 || !type || !reading || query.include !== undefined) continue
    const phantoms = unreadPhantoms(reading.access[type])
    const readable = (reading.listed[type] ?? []).filter(({ id }) => !phantoms.has(id))
    const equalities = equalitiesOf(query).filter(({ path }) => isAttribute(path, readable))
    const named = omissionsOf({ meta: (body as Fields).meta }).flatMap((href) => at(href) ?? []).filter((target) => target.type === type && phantoms.has(target.id))
    if (!equalities.length || !named.length) continue
    const file = fileOf(reading.langcode, type)
    const found = learned.get(file) ?? new Map<string, Fields>()
    learned.set(file, found)
    for (const { id } of named) {
      const fields = found.get(id) ?? {}
      found.set(id, fields)
      for (const { path, value } of equalities) put(fields, path, typedAs(value, valuesAt(readable.map(({ attributes }) => attributes), path)))
    }
  }
  changeAttributes(context, learned, (values) => values)
  return learned
}

/**
 * Takes back what was learned and then replaced. The request it came from is left out, and the made-up value would match
 * filters that Drupal answers otherwise.
 *
 * @param context - The recording, once it is sanitized.
 * @param learned - What was learned.
 */
export const keepUnchanged = (context: RecordContext, learned: LearnedValues): void => {
  const counts = new Map<string, { values: number, ids: Set<string> }>()
  changeAttributes(context, learned, (values, { type, id, attributes }) => {
    const kept = Object.fromEntries(Object.entries(attributes ?? {}).filter(([field, value]) => JSON.stringify(value) === JSON.stringify(values[field])))
    const count = counts.get(type) ?? { values: 0, ids: new Set() }
    if (Object.keys(kept).length) counts.set(type, { values: count.values + Object.keys(kept).length, ids: count.ids.add(id) })
    return kept
  })
  for (const [type, { values, ids }] of counts) context.log(`  ${type}: ${values} value${values === 1 ? '' : 's'} learned of ${ids.size} omitted, from the filters of recorded requests that matched`)
}
