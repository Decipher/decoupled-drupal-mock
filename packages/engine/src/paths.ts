import type { HiddenField, HiddenOutcome, TypeFilters } from './types.js'

/** What the path check reads of the dump. */
export interface Schema {
  filters: (type: string) => TypeFilters | undefined
  /** A type's field names, or nothing when the dump holds no resource of it to read them from. */
  fields: (type: string) => Set<string> | undefined
  /** The types a relationship reaches, none when it holds no data, or nothing when the field is not a relationship. */
  targets: (type: string, field: string) => Set<string> | undefined
  /** Whether Drupal refuses this reader the fields it refused a visitor on a type. */
  refuses: (type: string) => boolean
  /** What Drupal answered this reader by a field it does not see on a type, where the recording asked. */
  hidden?: (type: string, field: string) => HiddenField | undefined
}

/** Drupal's answer to a path it will not filter or sort by. */
export interface PathError { status: 400 | 403 | 500, detail: string }

const tick = (name: string): string => `\`${name}\``
const nested = (detail: string): PathError => ({ status: 400, detail: `Invalid nested filtering. ${detail}` })
const missing = (field: string, path: string): PathError => nested(`The field ${tick(field)}, given in the path ${tick(path)}, does not exist.`)
const elided = (property: string, path: string, kept: string, given: string): PathError => nested(`The property ${tick(property)}, given in the path ${tick(path)}, does not exist. Filter by ${tick(kept)}, not ${tick(given)} (the JSON:API module elides property names from single-property fields).`)
const failure = (detail: string): PathError => ({ status: 500, detail })

/** For a failure whose words a recording does not have. */
const UNSAID = 'Drupal failed to answer.'
/** Drupal's refusal as it gave it, which can end with a reason of its own, naming this path. */
const refusal = (detail: string | undefined, field: string, path: string): PathError => ({
  status: 403,
  detail: (detail || `The current user is not authorized to filter by the ${tick(field)} field, given in the path ${tick(field)}.`).replace(/(given in the path )`[^`]*`/, (_, words: string) => `${words}${tick(path)}`),
})

/**
 * Checks a filter or sort path as JSON:API's field resolver walks it: each field must exist on the types reached so
 * far, the reader must be allowed to filter by it, and its last part must be one Drupal resolves. What Drupal decides
 * per site comes from the build's probes. The grammar around it is the resolver's own.
 *
 * @param schema - What the dump knows of the types.
 * @param type - The collection's resource type.
 * @param path - The path, such as `uid.entity:user.name`.
 * @param use - Whether it is a sort's path, which Drupal can answer otherwise than a filter's, and a filter's operator.
 * @returns Drupal's error, or nothing when Drupal resolves the path.
 */
export const checkPath = (schema: Schema, type: string, path: string, { sorts = false, operator = '=' }: { sorts?: boolean, operator?: string } = {}): PathError | undefined => {
  const segments = path.split('.')
  const filtersOf = (types: Set<string>) => [...types].map((current) => schema.filters(current))
  const known = (types: Set<string>, field: string): boolean | undefined => {
    const sets = [...types].map((current) => schema.fields(current))
    if (sets.some((set) => set === undefined)) return undefined
    if (filtersOf(types).every((filters) => filters?.missing?.includes(field))) return false
    return field === 'id' || field === 'type' || sets.some((set) => set!.has(field))
  }
  if (schema.filters(type)?.config) {
    const [head] = segments
    if (known(new Set([type]), head!) === false) return missing(head!, path)
    const failed = schema.filters(type)?.failures?.[head!]
    return segments.length === 1 && failed ? failure(failed) : undefined
  }
  let types = new Set([type])
  const named: string[] = []
  for (let index = 0; index < segments.length; index++) {
    const field = segments[index]!
    named.push(field)
    // A field the reader does not see is on no resource, and Drupal does not say that it is missing.
    const hidden = [...types].map((current) => schema.hidden?.(current, field)).filter((entry): entry is HiddenField => !!entry)
    const outcomes = hidden.map((entry): HiddenField | HiddenOutcome => (sorts && 'sort' in entry && entry.sort) || entry)
    const refused = outcomes.find((entry): entry is HiddenOutcome => entry.state === 'refused')
    if (refused) return refusal(refused.detail, field, named.join('.'))
    // Drupal's own answer stands, whether or not the dump has a resource to read the fields of.
    if (outcomes.length === types.size && outcomes.every((entry) => entry.state === 'missing')) return missing(field, path)
    if (known(types, field) === false && outcomes.every((entry) => entry.state === 'missing')) return missing(field, path)
    const filters = filtersOf(types)
    if ([...types].some((current, at) => schema.refuses(current) && filters[at]?.refused?.includes(field))) return refusal(undefined, field, named.join('.'))
    const incomplete = outcomes.find((entry) => entry.state === 'incomplete')
    const specifiers = filters.find((entry) => entry?.specifiers?.[field])?.specifiers?.[field] || incomplete?.specifiers
    const failures = Object.assign({}, ...filters.map((entry) => entry?.failures || {})) as Record<string, string>
    const rest = segments.slice(index + 1)
    // What Drupal answered by the very path asked for, on each type that recorded it.
    const asked: HiddenOutcome[] = []
    for (const entry of outcomes) {
      if (entry.state === 'failed') failures[field] = entry.detail || UNSAID
      if (entry.state !== 'incomplete' || !entry.below) continue
      const below = (sorts && entry.below.sort) || entry.below
      if (below.state === 'failed') failures[entry.below.path] = below.detail || UNSAID
      if ([field, ...rest].join('.') === entry.below.path) asked.push(below)
    }
    const refusedBelow = asked.find((entry) => entry.state === 'refused')
    if (refusedBelow) return refusal(refusedBelow.detail, field, [...named, ...rest].join('.'))
    const failedBelow = asked.find((entry) => entry.state === 'failed')
    if (failedBelow) return failure(failedBelow.detail || UNSAID)
    if (asked.length === types.size && asked.every((entry) => entry.state === 'missing')) return missing(rest[rest.length - 1] || field, path)
    // Every type the relationship reaches from any type so far, so the order of the data changes nothing.
    const reached = [...types].map((current) => schema.targets(current, field)).filter((set): set is Set<string> => !!set)
    // A relationship the reader does not see is known by what a path to it must end with, and its types are not.
    const targets = reached.length || incomplete?.specifiers.includes('id') ? new Set(reached.flatMap((set) => [...set])) : undefined
    if (!rest.length) {
      if (failures[field]) return failure(failures[field])
      // Whether a relationship is there at all can be asked of the relationship itself.
      if (specifiers?.includes('id') && /^IS (NOT )?NULL$/.test(operator)) return undefined
      if (specifiers) return nested(`The field ${tick(field)}, given in the path ${tick(path)} is incomplete, it must end with one of the following specifiers: ${specifiers.map(tick).join(', ')}.`)
      return undefined
    }
    const [next, ...after] = rest as [string, ...string[]]
    if (targets) {
      if (next === 'id') return after.length ? elided(after[0]!, path, segments.slice(0, index + 2).join('.'), segments.slice(0, index + 3).join('.')) : undefined
      if (next === 'meta') {
        if (!after.length) return undefined
        const [property, ...beyond] = after as [string, ...string[]]
        if (property !== 'drupal_internal__target_id' && !specifiers?.includes(`meta.${property}`)) return missing(property, path)
        if (failures[`${field}.meta.${property}`]) return failure(failures[`${field}.meta.${property}`]!)
        return beyond.length ? failure(`Invalid specifier '${beyond[0]}'`) : undefined
      }
      // A relationship the dump holds no target of reaches types nothing can be known of.
      if (!targets.size) return undefined
      // Drupal resolves the next field on the types the relationship reaches, whatever type `entity:type` names.
      named.push(...new Set([...targets].map((target) => `entity:${target.split('--')[0]}`)))
      if (/^entity(:.+)?$/.test(next)) {
        if (!after.length) return undefined
        index++
      }
      types = targets
      continue
    }
    if (specifiers) {
      if (!specifiers.includes(next)) return nested(`The property ${tick(next)}, given in the path ${tick(path)}, does not exist. Must be one of the following property names: ${specifiers.map(tick).join(', ')}.`)
      if (failures[`${field}.${next}`]) return failure(failures[`${field}.${next}`]!)
      return after.length ? failure(`Invalid specifier '${after[0]}'`) : undefined
    }
    // A type the build never probed keeps the reading it had before: any property below a field.
    if (!filters.some(Boolean)) return undefined
    return elided(next, path, segments.slice(0, index + 1).join('.'), segments.slice(0, index + 2).join('.'))
  }
  return undefined
}

/** What the include check reads of the dump. */
export interface Relations {
  /** The types a relationship may reach, whether or not its data names them, or none when nothing says. */
  targets: (type: string, field: string) => Set<string> | undefined
  /** A type's relationship names, or nothing when the dump holds no resource of it to read them from. */
  relationships: (type: string) => string[] | undefined
  /** Whether the dump knows of a field on a type that no resource shows this reader. */
  unseen: (type: string, field: string) => boolean
}

/** Drupal's words for each nested path are joined at every level, which types that reach each other can double each time. */
const LONGEST_REFUSAL = 10_000

/**
 * Why Drupal refuses an include on each of the types it is asked of, or nothing for a type that takes it. The path is
 * walked forwards for the types each step reaches, then backwards for the words, as Drupal joins them from the end. A
 * loop does both, as a request may name a path of any length.
 */
const refusesInclude = (relations: Relations, types: Set<string>, path: string[]): Map<string, string | undefined> => {
  const steps = [types]
  for (const field of path.slice(0, -1)) {
    const reached = [...steps[steps.length - 1]!].filter((type) => relations.relationships(type)?.includes(field) && !relations.unseen(type, field))
    const next = new Set(reached.flatMap((type) => [...relations.targets(type, field) || []]))
    if (!next.size) break
    steps.push(next)
  }
  let below = new Map<string, string | undefined>()
  for (let step = steps.length - 1; step >= 0; step--) {
    const field = path[step]
    const refusals = new Map<string, string | undefined>()
    for (const type of steps[step]!) {
      const names = relations.relationships(type)
      // PHP takes `0` for empty.
      if (!field || field === '0') refusals.set(type, 'Empty include path.')
      else if (!names || relations.unseen(type, field)) refusals.set(type, undefined)
      else if (!names.includes(field)) refusals.set(type, `${tick(field)} is not a valid relationship field name.${names.length ? ` Possible values: ${names.join(', ')}.` : ''}`)
      else {
        // Nothing can be known of the types of a relationship with neither settings nor data. Drupal refuses a path that every type refuses.
        const said = step < path.length - 1 ? [...relations.targets(type, field) || []].map((target) => below.get(target)) : []
        if (!said.length || said.includes(undefined)) {
          refusals.set(type, undefined)
          continue
        }
        const joined = [...new Set(said)].join(' ')
        const words = joined.length > LONGEST_REFUSAL ? said[0]! : joined
        refusals.set(type, step ? words : `${tick(path.join('.'))} is not a valid include path. ${words}`)
      }
    }
    below = refusals
  }
  return below
}

/** A function of a type and a field that reads the dump once for each pair. */
const once = <T>(read: (type: string, field: string) => T) => {
  const kept = new Map<string, T>()
  return (type: string, field = ''): T => {
    const key = `${type} ${field}`
    if (!kept.has(key)) kept.set(key, read(type, field))
    return kept.get(key) as T
  }
}

/**
 * Checks the paths of an `include` as JSON:API's include resolver does: against each type the document holds, so an
 * empty list takes any path.
 *
 * @param relations - What the dump knows of the types' relationships.
 * @param types - The types of the document's resources.
 * @param paths - The paths, such as `field_media_image.uid`.
 * @returns Drupal's error, or nothing when every path is one it can walk.
 */
export const checkInclude = (relations: Relations, types: string[], paths: string[]): PathError | undefined => {
  const read: Relations = { relationships: once(relations.relationships), unseen: once(relations.unseen), targets: once(relations.targets) }
  const asked = new Set(types)
  const refusals = paths.map((path) => refusesInclude(read, asked, path.split('.').map((part) => part.trim())))
  for (const type of asked) {
    for (const refused of refusals) {
      const detail = refused.get(type)
      if (detail) return { status: 400, detail }
    }
  }
  return undefined
}
