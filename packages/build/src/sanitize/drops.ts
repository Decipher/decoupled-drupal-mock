// Decides what is left out of a snapshot once its types are read: whole types, and resources that are published and that
// a visitor still does not read. It changes no resource, which is the work of document.ts.
import type { Access, Resource } from 'decoupled-drupal-mock'
import { idOf } from './keys.ts'
import { decideType, fieldsOf } from './policy.ts'
import type { Policy, TypeDecision } from './policy.ts'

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
  /** How many are unpublished, and no visitor reads. */
  unpublished: number
  /** How many are left out of a type that stays as they are published and hidden, and as they are unpublished. */
  hidden: number
  drafts: number
}

export interface Drops {
  /** What was decided of each type that was read. */
  decisions: Map<string, TypeDecision>
  /** The resources that are left out of types that stay, as `idOf` names them. */
  hidden: Set<string>
  /** What was read of each type. */
  counts: Map<string, TypeCounts>
}

/** What the languages say of one resource together. */
interface Standing { visible: boolean, unpublished: boolean }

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
    for (const { id, attributes } of resources[type] ?? []) {
      if (unread.has(id)) continue
      const { visible: before, unpublished } = standings.get(id) ?? { visible: false, unpublished: true }
      standings.set(id, { visible: before || (!forbidden && (!seen || seen.has(id))), unpublished: unpublished && attributes?.status === false })
    }
  }
  return standings
}

/**
 * Decides what is left out.
 *
 * @param policy - The rules.
 * @param languages - What was read, in each language.
 * @param isConfig - Whether a type is configuration. Its `status` says that it is turned on, and not that it is published.
 * @param types - The types to decide on. Every one that was read by default.
 */
export const findDrops = (policy: Policy, languages: LanguageRead[], isConfig: (type: string) => boolean, types = new Set(languages.flatMap(({ resources }) => Object.keys(resources)))): Drops => {
  const decisions: Drops['decisions'] = new Map()
  const hidden: Drops['hidden'] = new Set()
  const counts: Drops['counts'] = new Map()
  for (const type of types) {
    const config = isConfig(type)
    const standings = [...standingsOf(type, languages)]
    const unpublished = ({ unpublished: said }: Standing): boolean => said && !config
    const count: TypeCounts = {
      read: standings.length,
      visible: standings.filter(([, { visible }]) => visible).length,
      unpublished: standings.filter(([, standing]) => unpublished(standing) && !standing.visible).length,
      hidden: 0,
      drafts: 0,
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
      if (standing.visible || (decision.action === 'permitted' && unpublished(standing))) continue
      hidden.add(idOf({ type, id }))
      count[unpublished(standing) ? 'drafts' : 'hidden']++
    }
  }
  return { decisions, hidden, counts }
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
