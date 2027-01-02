// What changed of what each reader may read. The rules are shape. Which resources they let through is content, as an
// editor changes that by publishing one. It is given values and returns what it found.
import type { Access } from 'decoupled-drupal-mock'
import { same } from './sides.ts'
import type { TypePair } from './resources.ts'

/** What a reader may read of a type, with the rules that `record` keeps for unpublished content. */
export type Entry = Access & { unpublished?: unknown }

/** The ids of a type that comparing the rules takes, so the resources need not be held. */
export interface Known {
  /** The ids each side has. */
  ids: [string[], string[]]
  /** The entities on both sides that are published as before, by the id on each. */
  settled: Array<[string, string]>
  /** The ids on each side that the administrator is refused, which the visitor's access names for every reader. */
  phantoms: [ReadonlySet<string>, ReadonlySet<string>]
}

export const knownOf = ({ from = [], to = [], common }: TypePair, phantoms: Known['phantoms']): Known => ({
  phantoms,
  ids: [from.map(({ id }) => id), to.map(({ id }) => id)],
  settled: common.filter(([was, is]) => same(was.attributes?.status, is.attributes?.status)).map(([was, is]) => [was.id, is.id]),
})

/**
 * Whether a reader may read a resource, as the mock decides it. One that the administrator is refused is refused to every
 * reader whose own access does not name it as visible.
 */
const mayRead = ({ forbidden, visible }: Entry, id: string, phantoms: ReadonlySet<string>): boolean => !forbidden && (visible ? visible.includes(id) : !phantoms.has(id))

/** The rules that say something only when the reader gets a resource of the type. */
const readerRules = ({ hidden = [], unsortable = [], unfilterable }: Entry): unknown => [[...hidden].sort(), [...unsortable].sort(), !!unfilterable]

/**
 * Whether a reader reads a type by other rules, as far as two snapshots tell it: it may not list the type, it lost a field
 * on every resource, or it may no longer read one that is published as before.
 *
 * @param from - What the reader could read, or nothing when that was all.
 * @param to - What it can read now.
 * @param known - The resources of the type. A type that one side lacks has none.
 */
export const rulesDiffer = (from: Entry = {}, to: Entry = {}, known: Known | undefined): boolean => {
  if (!!from.forbidden !== !!to.forbidden) return true
  if (from.unpublished && to.unpublished && !same(from.unpublished, to.unpublished)) return true
  if (!known) return false
  const [before, after] = known.phantoms
  const reads = known.ids[0].some((id) => mayRead(from, id, before)) && known.ids[1].some((id) => mayRead(to, id, after))
  return (reads && !same(readerRules(from), readerRules(to))) || known.settled.some(([was, is]) => mayRead(from, was, before) !== mayRead(to, is, after))
}

type ByType = Record<string, Entry>

/** Sorts the types whose entry differs into the ones with other rules and the ones with other resources. */
export const compareTypes = (from: ByType, to: ByType, known: (type: string) => Known | undefined): { rules: string[], resources: string[] } => {
  const changed = [...new Set([...Object.keys(from), ...Object.keys(to)])].filter((type) => !same(from[type], to[type])).sort()
  const rules = changed.filter((type) => rulesDiffer(from[type], to[type], known(type)))
  return { rules, resources: changed.filter((type) => !rules.includes(type)) }
}
