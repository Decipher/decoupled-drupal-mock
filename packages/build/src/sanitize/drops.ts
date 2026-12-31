// Decides what is left out of a snapshot once its types are read: whole types, and resources that are published and that
// a visitor still does not read. It changes no resource, which is the work of document.ts.
import type { Access, Resource } from 'decoupled-drupal-mock'
import { idOf } from './keys.ts'
import { decideType, fieldsOf } from './policy.ts'
import type { Policy, TypeDecision } from './policy.ts'
import type { Unreferenced } from './unreferenced.ts'

/** What was read of the site in one language. */
export interface LanguageRead {
  /** What the build's own reader got, by type. */
  resources: Record<string, Resource[]>
  /** What a visitor may read of each type, where that is not all of it. */
  access: Record<string, Access>
}

/** How many resources of a type were read, by their ids. */
export interface TypeCounts {
  read: number
  /** How many of them a visitor reads. */
  visible: number
  /** How many are unpublished, and no visitor reads. A private file that is left out is not among them. */
  unpublished: number
  /** How many are left out of a type that stays as they are published and hidden, and as they are unpublished. */
  hidden: number
  drafts: number
  /** How many are left out that Drupal named as omitted and that nobody read. */
  unread: number
  /** How many are left out as they are private files, which no snapshot has the bytes of. */
  private: number
  /** How many are left out as nothing refers to them, and as something does at another revision. */
  unreferenced: number
  revisions: number
}

export interface Drops {
  /** What was decided of each type that was read. */
  decisions: Map<string, TypeDecision>
  /** The resources that are left out of types that stay, as `idOf` names them. */
  hidden: Set<string>
  /** The unpublished ones that stay, of the types that lose what is hidden. */
  drafts: Set<string>
  /** What was read of each type. */
  counts: Map<string, TypeCounts>
  /** The parts of content that stay and that nothing points at. */
  parts: Unreferenced
}

/** What is known before anything is read. */
export const noDrops = (): Drops => ({ decisions: new Map(), hidden: new Set(), drafts: new Set(), counts: new Map(), parts: { unreferenced: new Set(), revisions: new Set() } })

/** What the languages say of one resource together. */
interface Standing { visible: boolean, unpublished: boolean, privateFile: boolean }

/** Whether a resource is a file that the site only serves to those it checks. */
const isPrivateFile = ({ type, attributes }: Resource): boolean => type === 'file--file' && !!(attributes?.uri as { value?: string } | undefined)?.value?.startsWith('private:')

/**
 * What is known of each resource of a type. A visitor reads it when they do in any language. It is unpublished when each
 * copy says so. An entity that JSON:API gives to nobody was not read, so it does not count.
 */
const standingsOf = (type: string, languages: LanguageRead[]): Map<string, Standing> => {
  const standings = new Map<string, Standing>()
  for (const { resources, access } of languages) {
    const { forbidden, visible, phantom } = access[type] ?? {}
    const seen = visible && new Set(visible)
    const unread = new Set(phantom)
    for (const resource of resources[type] ?? []) {
      const { id, attributes } = resource
      if (unread.has(id)) continue
      const { visible: before, unpublished } = standings.get(id) ?? { visible: false, unpublished: true }
      standings.set(id, { visible: before || (!forbidden && (!seen || seen.has(id))), unpublished: unpublished && attributes?.status === false, privateFile: isPrivateFile(resource) })
    }
  }
  return standings
}

/**
 * The resources that Drupal named in the lists of a type and gave to no reader, in any language. All that is known of one
 * is its type and its id, so it can be a draft, or published and hidden.
 */
const unreadOf = (type: string, languages: LanguageRead[], standings: ReadonlyMap<string, Standing>): Set<string> =>
  new Set(languages.flatMap(({ access }) => [...access[type]?.phantom ?? [], ...access[type]?.omitted ?? []]).filter((id) => !standings.has(id)))

/**
 * Decides what is left out.
 *
 * @param policy - The rules.
 * @param languages - What was read, in each language.
 * @param isConfig - Whether a type is configuration. Its `status` says that it is turned on, and not that it is published.
 * @param types - The types to decide on. Every one that was read by default.
 */
export const findDrops = (policy: Policy, languages: LanguageRead[], isConfig: (type: string) => boolean, types = new Set(languages.flatMap(({ resources }) => Object.keys(resources)))): Drops => {
  const drops = noDrops()
  const { decisions, hidden, drafts, counts } = drops
  for (const type of types) {
    const config = isConfig(type)
    const known = standingsOf(type, languages)
    const standings = [...known]
    const unpublished = ({ unpublished: said }: Standing): boolean => said && !config
    const count: TypeCounts = {
      read: standings.length,
      visible: standings.filter(([, { visible }]) => visible).length,
      unpublished: standings.filter(([, standing]) => unpublished(standing) && !standing.visible).length,
      hidden: 0,
      drafts: 0,
      unread: 0,
      private: 0,
      unreferenced: 0,
      revisions: 0,
    }
    counts.set(type, count)
    const decision = decideType(policy, type, {
      ...count,
      fields: fieldsOf(languages.flatMap(({ resources }) => resources[type] ?? [])),
    })
    decisions.set(type, decision)
    if (decision.action !== 'seen' && decision.action !== 'permitted') continue
    // An unpublished one stays under `permitted`, whatever type it is of. Who may read it is not recorded yet.
    for (const [id, standing] of standings) {
      if (standing.privateFile) {
        hidden.add(idOf({ type, id }))
        count.private++
        // It is counted as a private file, and is none of the unpublished ones that can stay.
        if (unpublished(standing) && !standing.visible) count.unpublished--
        continue
      }
      if (standing.visible) continue
      if (decision.action === 'permitted' && unpublished(standing)) {
        drafts.add(idOf({ type, id }))
        continue
      }
      hidden.add(idOf({ type, id }))
      count[unpublished(standing) ? 'drafts' : 'hidden']++
    }
    // Nothing tells whether one of these may stay, so its type decides, and only `keep` keeps what no visitor reads.
    for (const id of unreadOf(type, languages, known)) {
      hidden.add(idOf({ type, id }))
      count.unread++
    }
  }
  return drops
}

/**
 * Adds what was decided of more types, such as the accounts, which are read last.
 *
 * @param drops - What was decided before. It is changed.
 * @param more - What was decided since.
 */
export const addDrops = (drops: Drops, more: Drops): void => {
  for (const [type, count] of more.counts) drops.counts.set(type, count)
  for (const [type, decision] of more.decisions) drops.decisions.set(type, decision)
  for (const id of more.hidden) drops.hidden.add(id)
}

/** The record of what a reader may see of one type, without the resources that are dropped. */
const prunedEntry = (entry: Access, isDropped: (id: string) => boolean): Access => {
  const pruned = { ...entry }
  const keep = (ids: string[]): string[] => ids.filter((id) => !isDropped(id))
  if (entry.visible) pruned.visible = keep(entry.visible)
  if (entry.phantom) pruned.phantom = keep(entry.phantom)
  if (entry.omitted) pruned.omitted = keep(entry.omitted)
  if (entry.withheld) pruned.withheld = Object.fromEntries(Object.entries(entry.withheld).filter(([id]) => !isDropped(id)))
  // A reason without ids is given for every resource, so one that loses all of its ids has to go.
  if (entry.refusals) pruned.refusals = Object.fromEntries(Object.entries(entry.refusals).map(([detail, ids]) => [detail, ids, keep(ids)] as const).filter(([, ids, kept]) => !ids.length || kept.length).map(([detail, , kept]) => [detail, kept]))
  return pruned
}

/**
 * The record of what a visitor may read, without what is dropped. Of a dropped type it only says whether a visitor may
 * list it, as the mock still answers for each type the site's index names.
 *
 * @param access - The record of one language.
 * @param isDropped - Whether a resource is left out, or the whole of a type when no id is given.
 */
export const pruneAccess = (access: Record<string, Access>, isDropped: (type: string, id?: string) => boolean): Record<string, Access> => Object.fromEntries(Object.entries(access).flatMap(([type, entry]): Array<[string, Access]> => {
  if (!isDropped(type)) return [[type, prunedEntry(entry, (id) => isDropped(type, id))]]
  return entry.forbidden ? [[type, { forbidden: true }]] : []
}))
