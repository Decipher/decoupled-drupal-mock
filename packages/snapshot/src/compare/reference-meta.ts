// The keys that every reference of a field gained or lost in its meta. A module that adds a property to references does
// that to all of them at once, which is shape and no change of a resource. It is given values and returns what it found.
import type { Resource, ResourceIdentifier } from 'decoupled-drupal-mock'
import type { ReferenceChange } from './findings.ts'
import { both } from './sides.ts'

/** What Drupal gives in place of an entity that is not there. Its meta has a help link and none of the reference's properties. */
const OF_NO_ENTITY = ['virtual', 'missing']

/** The key by which JSON:API tells references to one thing in one list apart. It comes with the list, so it is content. */
const ARITY = 'arity'

/** How many references a field has, and how many of those have each key. */
interface Counted { references: number, keys: Map<string, number> }

/** A field of a type, as one key. */
const fieldOf = (type: string, field: string): string => `${type} ${field}`

const count = (resources: Iterable<Resource>): Map<string, Counted> => {
  const fields = new Map<string, Counted>()
  for (const { type, relationships = {} } of resources) {
    for (const [name, { data }] of Object.entries(relationships)) {
      for (const { id, meta = {} } of [data ?? []].flat() as ResourceIdentifier[]) {
        if (OF_NO_ENTITY.includes(id)) continue
        const field = fields.get(fieldOf(type, name)) ?? fields.set(fieldOf(type, name), { references: 0, keys: new Map() }).get(fieldOf(type, name))!
        field.references += 1
        for (const key of Object.keys(meta)) if (key !== ARITY) field.keys.set(key, (field.keys.get(key) ?? 0) + 1)
      }
    }
  }
  return fields
}

/** The keys that each reference of the one has and no reference of the other. */
const onlyIn = (one: Counted, other: Counted): string[] => [...one.keys].filter(([key, times]) => times === one.references && !other.keys.has(key)).map(([key]) => key)

/** What became of the meta of references, and the keys to leave out where resources are compared. */
export interface ReferenceMeta {
  changes: ReferenceChange[]
  /** The keys that a field of a type gained or lost. */
  leftOut: (type: string, field: string) => ReadonlySet<string>
}

const NONE: ReadonlySet<string> = new Set()

/**
 * Finds the keys that all references of a field have in one snapshot and none has in the other, over its languages. A
 * field that has no reference in one of them says nothing.
 *
 * @param from - Every resource of the old snapshot.
 * @param to - Every resource of the new one.
 */
export const compareReferenceMeta = (from: Iterable<Resource>, to: Iterable<Resource>): ReferenceMeta => {
  const [before, after] = [count(from), count(to)]
  const common = both(before.keys(), after.keys()).filter((field) => before.has(field) && after.has(field))
  const found = new Map(common.map((field) => [field, { gained: onlyIn(after.get(field)!, before.get(field)!), lost: onlyIn(before.get(field)!, after.get(field)!) }]))
  const changes = (['gained', 'lost'] as const).flatMap((change) => both([...found.values()].flatMap((keys) => keys[change]), []).map((key) => {
    const changed = common.filter((field) => found.get(field)![change].includes(key))
    const fields: Record<string, string[]> = {}
    for (const [type, name] of changed.map((field) => field.split(' ') as [string, string])) (fields[type] ??= []).push(name)
    return { key, change, everywhere: changed.length === common.length, fields }
  }))
  const leftOut = new Map([...found].map(([field, { gained, lost }]) => [field, new Set([...gained, ...lost])]))
  return { changes, leftOut: (type, field) => leftOut.get(fieldOf(type, field)) ?? NONE }
}
