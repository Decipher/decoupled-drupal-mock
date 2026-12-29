// Decides which recorded requests a sanitized snapshot can no longer answer as the site did. Those are left out, as a
// recording is evidence of what Drupal answers. It reads the query of a request and the shape of its answer.
import { parseFilter, parseQuery } from 'decoupled-drupal-mock'
import type { Resource, ResourceIdentifier } from 'decoupled-drupal-mock'
import { eachResource, isFields, isIdentifier } from './document.ts'

/** Why a request is left out. */
export const REASONS = {
  dropped: 'its answer had something that is left out, or counted or filtered by it',
  replaced: 'it filters or sorts by a field with a replaced value',
  named: 'its URL has a value that was replaced',
  skipped: 'it asks for a type that is left out or a path the config skips, so it was not sent',
  limited: 'it goes by resources past a limit, which were not read',
} as const
export type Reason = keyof typeof REASONS

/** The relationships of the site: the types each one leads to, by type and field. */
export type Relations = ReadonlyMap<string, ReadonlyMap<string, ReadonlySet<string>>>

/** What the query of a request is judged by. */
export interface QueryRules {
  relations: Relations
  /** The relationships that lost a reference, as `<type>.<field>`. */
  emptied: ReadonlySet<string>
  /** The path of each replaced value, by type. */
  replaced: ReadonlyMap<string, ReadonlySet<string>>
  /** Whether the config skips a type. The references to one stay, and the snapshot has no resource of it. */
  isSkipped: (type: string) => boolean
}

/** Finds the types each relationship of some resources leads to. */
export const relationsOf = (resources: Iterable<Resource>): Relations => {
  const relations = new Map<string, Map<string, Set<string>>>()
  for (const { type, relationships } of resources) {
    const fields = relations.get(type) ?? new Map<string, Set<string>>()
    relations.set(type, fields)
    for (const [field, { data }] of Object.entries(relationships ?? {})) {
      const targets = fields.get(field) ?? new Set<string>()
      fields.set(field, targets)
      for (const target of [data ?? []].flat()) targets.add(target.type)
    }
  }
  return relations
}

/** Whether a page of an answer says how much there is beside it, which a dropped resource changes. A count of none says that there is nothing. */
const countsOthers = ({ links, meta }: Record<string, unknown>): boolean => (isFields(links) && (!!links.next || !!links.prev)) || (isFields(meta) && !!meta.count)

/** Whether an answer says that something is omitted from it. */
const omits = ({ meta }: Record<string, unknown>): boolean => isFields(meta) && !!meta.omitted

/** The types a document lists. */
const listedTypes = (body: unknown): string[] => isFields(body) ? [body.data].flat().filter(isIdentifier).map(({ type }) => type) : []

/**
 * Whether an answer had something that is left out. It did when a dropped resource is in it. A page did too when it
 * counts the resources of a type that lost some, or links to the ones before or after it.
 *
 * @param body - The answer's body, as the site gave it.
 * @param isDropped - Whether a resource is left out.
 * @param loses - Whether a type that stays can have lost a resource.
 * @param asked - The types the request asks for, as a page can have nothing on it.
 */
export const heldDropped = (body: unknown, isDropped: (target: ResourceIdentifier) => boolean, loses: (type: string) => boolean, asked: string[] = []): boolean => {
  let held = false
  eachResource(body, (resource) => { held ||= isDropped(resource) })
  if (held || !isFields(body)) return held
  const isPage = countsOthers(body)
  return (isPage && asked.some(loses)) || ((isPage || omits(body)) && listedTypes(body).some(loses))
}

const list = (value: unknown): string[] => typeof value === 'string' ? value.split(',').map((path) => path.trim().replace(/^-/, '')) : []

/** The paths a query filters and sorts by. */
export const askedPaths = (search: string): string[] => {
  const { filter, sort } = parseQuery(search)
  const sorts = isFields(sort) ? Object.values(sort).flatMap((item) => isFields(item) ? list(item.path) : list(item)) : list(sort)
  try {
    return [...sorts, ...Object.values(parseFilter(filter).conditions).map(({ path }) => path)]
  } catch {
    // Drupal refuses it too. Each name could be a path.
    return [...sorts, ...Object.keys(Object(filter) as object)]
  }
}

const overlap = (one: string, other: string): boolean => one === other || one.startsWith(`${other}.`) || other.startsWith(`${one}.`)

/** Follows one path from a type, through its relationships. `reached` is set for the types that one leads to. */
const judgePath = (path: string[], types: Iterable<string>, rules: QueryRules, reached = false): Reason | undefined => {
  const [field, ...rest] = path
  if (field === undefined) return undefined
  const [entity, only] = field.split(':')
  if (entity === 'entity') return judgePath(rest, only ? [...types].filter((type) => type.split('--')[0] === only) : types, rules, reached)
  for (const type of types) {
    if (reached && rules.isSkipped(type)) return 'dropped'
    if (rules.emptied.has(`${type}.${field}`)) return 'dropped'
    if ([...rules.replaced.get(type) ?? []].some((replaced) => overlap(replaced, path.join('.')))) return 'replaced'
    // The id and the meta of a target are in the reference itself. Anything else is read of the target.
    const targets = rest[0] === 'id' || rest[0] === 'meta' ? [] : rules.relations.get(type)?.get(field) ?? []
    const reason = judgePath(rest, targets, rules, true)
    if (reason) return reason
  }
  return undefined
}

/**
 * Finds why the query of a request cannot be answered as the site did: it goes by a field with a replaced value, or
 * through a relationship that lost a reference or leads to a type that was not read.
 *
 * @param search - The query, without its `?`.
 * @param types - The types it asks for.
 * @param rules - What was replaced and dropped.
 */
export const judgeQuery = (search: string, types: Iterable<string>, rules: QueryRules): Reason | undefined => {
  for (const path of askedPaths(search)) {
    const reason = judgePath(path.split('.').filter((part) => !/^\d+$/.test(part)), [...types], rules)
    if (reason) return reason
  }
  return undefined
}

/** Where the collections of a language are: the path of each type, and the language's prefix with its slash. */
export interface Collections { lang: string, isDefault: boolean, paths: Record<string, string> }

/** What a path below a collection is of: its type, and the resource and the relationship it names. */
export interface Place { lang: string, type: string, id?: string | undefined, field?: string | undefined }

/** Finds the collection of one language that a path is, or is below. A slash at its end says nothing, as in the mock. */
const placeIn = (pathname: string, { lang, paths }: Collections, startOf: (path: string) => string): Place | undefined => {
  for (const [type, path] of Object.entries(paths)) {
    const start = startOf(path)
    if (pathname !== start && !pathname.startsWith(`${start}/`)) continue
    const [id, field] = pathname.slice(start.length).split('/').filter(Boolean)
    return { lang, type, id, field }
  }
  return undefined
}

/**
 * Finds the collection that a path is, or is below. The default language answers without its prefix too, where no
 * language has the path as it is.
 *
 * @param pathname - The path of a request.
 * @param collections - The collections of each language.
 */
export const placeOf = (pathname: string, collections: Collections[]): Place | undefined => {
  for (const one of collections) {
    const place = placeIn(pathname, one, (path) => path)
    if (place) return place
  }
  const main = collections.find(({ isDefault }) => isDefault)
  return main && placeIn(pathname, main, (path) => path.startsWith(`${main.lang}/`) ? path.slice(main.lang.length) : path)
}

/**
 * The types a request asks for. A path below a resource asks for what its relationship leads to. For any other path the
 * answer tells, and without one it can be any type.
 *
 * @param pathname - The path of the request.
 * @param body - What the site answered.
 * @param collections - The collections of each language.
 * @param relations - The relationships of the site.
 */
export const askedTypes = (pathname: string, body: unknown, collections: Collections[], relations: Relations): string[] => {
  const place = placeOf(pathname, collections)
  if (place) return place.field === undefined ? [place.type] : [...relations.get(place.type)?.get(place.field) ?? []]
  const types = listedTypes(body)
  return types.length ? [...new Set(types)] : [...relations.keys()]
}
