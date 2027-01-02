// What changed among the resources: the fields of each type, which are its shape, and the entities, which are content.
// It is given values and returns what it found.
import type { Resource } from 'decoupled-drupal-mock'
import { stableKeyOf } from '../stable-keys.ts'
import { INSTALL_TIMES } from './align.ts'
import type { FieldChanges, TypeChanges, WithoutAttributes } from './findings.ts'
import type { ReferenceMeta } from './reference-meta.ts'
import { both, same } from './sides.ts'
import { sameRelationship } from './targets.ts'
import type { IsShared } from './targets.ts'

/** What names an entity in either snapshot: its internal id or machine name, else its UUID. */
const keyOf = (resource: Resource): string => stableKeyOf(resource.attributes) ?? resource.id

/** What a reader knows an entity by: its id, with its name or title. */
const labelOf = (resource: Resource): string => {
  const attributes = resource.attributes ?? {}
  const name = [attributes.name, attributes.title, attributes.label].find((value) => typeof value === 'string')?.replace(/\s+/g, ' ')
  const key = keyOf(resource)
  return name && name !== key ? `${key} (${name})` : key
}

/** The numbers of a revision, which each install counts for itself. The one of a vocabulary is its machine name. */
const REVISIONS = ['drupal_internal__vid', 'drupal_internal__revision_id']

/** Whether a field says when or in which revision an install has something, and nothing of what it has. */
const isOfInstall = (field: string, from: unknown, to: unknown): boolean => INSTALL_TIMES.includes(field) || (REVISIONS.includes(field) && typeof from === 'number' && typeof to === 'number')

/** The fields that differ between two versions of one entity, but for what each install makes. */
const changedFields = (from: Resource, to: Resource, isShared: IsShared, leftOut: ReferenceMeta['leftOut']): string[] => (['attributes', 'relationships'] as const).flatMap((part) => {
  const [a, b] = [from[part] ?? {}, to[part] ?? {}] as [Record<string, unknown>, Record<string, unknown>]
  return both(Object.keys(a), Object.keys(b)).filter((field) => (part === 'attributes' ? !isOfInstall(field, a[field], b[field]) && !same(a[field], b[field]) : !sameRelationship(a[field], b[field], isShared, leftOut(to.type, field))))
})

/** The kind of each field's value. One with no value has none, nor has an empty list, as PHP writes an empty map as one. */
const kindsOf = ({ attributes = {}, relationships = {} }: Resource): Map<string, string | undefined> => new Map([
  ...Object.entries(attributes).map(([field, value]) => [field, value === null || (Array.isArray(value) && !value.length) ? undefined : Array.isArray(value) ? 'array' : typeof value] as const),
  ...Object.entries(relationships).map(([field, { data }]) => [field, Array.isArray(data) ? 'list of references' : data ? 'reference' : undefined] as const),
])

/** One type in one language, as both snapshots have it. `common` has each entity that both have. */
export interface TypePair { type: string, language: string, from: Resource[] | undefined, to: Resource[] | undefined, common: Array<[Resource, Resource]> }

/** The entities by what names them. What several have names none of them, as when sanitizing gave each internal id the same value. */
const byOwnKey = (resources: Resource[]): Map<string, Resource> => {
  const found = new Map<string, Resource>()
  const shared = new Set<string>()
  for (const resource of resources) {
    const key = keyOf(resource)
    if (found.has(key)) shared.add(key)
    found.set(key, resource)
  }
  for (const key of shared) found.delete(key)
  return found
}

/** Matches the entities of a type by what names them, and by their UUID where that names no single one on both sides. */
export const pairOf = (type: string, language: string, from: Resource[] | undefined, to: Resource[] | undefined): TypePair => {
  const [before, after] = [byOwnKey(from ?? []), byOwnKey(to ?? [])]
  const matches = new Map((to ?? []).map((resource) => [resource, after.has(keyOf(resource)) ? before.get(keyOf(resource)) : undefined]))
  const taken = new Set(matches.values())
  const byId = new Map((from ?? []).filter((resource) => !taken.has(resource)).map((resource) => [resource.id, resource]))
  return { type, language, from, to, common: [...matches].flatMap(([is, named]) => { const was = named ?? byId.get(is.id); return was ? [[was, is]] : [] }) }
}

/** Whether a resource is a type and an id alone, as JSON:API gives one that the reader may not see. */
const isBare = ({ attributes = {}, relationships = {} }: Resource): boolean => !Object.keys(attributes).length && !Object.keys(relationships).length

/**
 * The entities that only one side has. One that is a type and an id alone can be on both sides under two UUIDs, so those
 * are apart. Where only one side has the type, every entity of it came or went.
 */
const unpairedOf = ({ from, to, common }: TypePair): Record<'removed' | 'added' | 'bareFrom' | 'bareTo', Resource[]> => {
  const paired = new Set(common.flat())
  const [removed, added] = [from, to].map((resources = []) => resources.filter((resource) => !paired.has(resource))) as [Resource[], Resource[]]
  if (!from || !to) return { removed, added, bareFrom: [], bareTo: [] }
  const isKnown = (resource: Resource): boolean => !isBare(resource)
  return { removed: removed.filter(isKnown), added: added.filter(isKnown), bareFrom: removed.filter(isBare), bareTo: added.filter(isBare) }
}

/** How many entities of a type in one language have nothing to compare, or nothing where none has. */
export const withoutAttributes = (pair: TypePair): WithoutAttributes | undefined => {
  const { bareFrom, bareTo } = unpairedOf(pair)
  return bareFrom.length || bareTo.length ? { type: pair.type, language: pair.language, from: bareFrom.length, to: bareTo.length } : undefined
}

/** Gathers the fields of each type over its languages. */
export const fieldComparer = () => {
  type Kinds = Map<string, Set<string>>
  const types = new Map<string, { sides: [Kinds | undefined, Kinds | undefined], changed: Set<string> }>()
  return {
    /**
     * Takes one language of a type.
     *
     * @param pair - The type.
     * @param isRead - Whether the snapshot of a side has the data of a resource. One that nobody could read has none.
     */
    add: ({ type, from, to, common }: TypePair, isRead: (side: 0 | 1, id: string) => boolean): void => {
      const entry = types.get(type) ?? types.set(type, { sides: [undefined, undefined], changed: new Set() }).get(type)!
      for (const [side, resources] of [[0, from], [1, to]] as const) {
        for (const resource of resources ?? []) {
          if (!isRead(side, resource.id)) continue
          const kinds = entry.sides[side] ??= new Map()
          for (const [field, kind] of kindsOf(resource)) {
            const found = kinds.get(field) ?? kinds.set(field, new Set()).get(field)!
            if (kind) found.add(kind)
          }
        }
      }
      for (const [was, is] of common) {
        const now = kindsOf(is)
        for (const [field, kind] of kindsOf(was)) if (kind && now.get(field) && now.get(field) !== kind) entry.changed.add(field)
      }
    },
    /** What changed, of the types that both sides have a resource of. */
    changes: (): Record<string, FieldChanges> => Object.fromEntries([...types].sort(([a], [b]) => a < b ? -1 : 1).flatMap(([type, { sides: [from, to], changed }]) => {
      if (!from || !to) return []
      const isOther = (field: string): boolean => changed.has(field) || (from.get(field)!.size > 0 && to.get(field)!.size > 0 && [...from.get(field)!].every((kind) => !to.get(field)!.has(kind)))
      const added = [...to.keys()].filter((field) => !from.has(field)).sort()
      const removed = [...from.keys()].filter((field) => !to.has(field)).sort()
      const kinds = [...to.keys()].filter((field) => from.has(field) && isOther(field)).sort()
      if (!added.length && !removed.length && !kinds.length) return []
      return [[type, { added, removed, kinds: Object.fromEntries(kinds.map((field) => [field, { from: [...from.get(field)!].sort(), to: [...to.get(field)!].sort() }])) }] as const]
    })),
  }
}

/**
 * What changed among the entities of a type in one language, or nothing.
 *
 * @param pair - The type.
 * @param limited - Whether a side has only some of them, so that one is not there says nothing of the site.
 * @param isShared - Whether an internal id names several targets.
 * @param leftOut - The keys that the references of a field gained or lost in their meta.
 */
export const compareEntities = (pair: TypePair, limited: boolean, isShared: IsShared, leftOut: ReferenceMeta['leftOut']): TypeChanges | undefined => {
  const { type, language, from, to, common } = pair
  const { added, removed } = unpairedOf(pair)
  const fields: Record<string, number> = {}
  const changed = common.filter(([was, is]) => {
    const differ = changedFields(was, is, isShared, leftOut)
    for (const field of differ) fields[field] = (fields[field] ?? 0) + 1
    return differ.length
  })
  if (from && to && !added.length && !removed.length && !changed.length) return undefined
  const named = (resources: Resource[]) => ({ count: resources.length, ...(limited ? {} : { labels: resources.map(labelOf) }) })
  return {
    type,
    language,
    from: from ? from.length : null,
    to: to ? to.length : null,
    added: named(added),
    removed: named(removed),
    changed: { count: changed.length, labels: changed.map(([was, is]) => labelOf(was) === labelOf(is) ? labelOf(is) : `${labelOf(is)}, was ${labelOf(was)}`) },
    fields,
  }
}
