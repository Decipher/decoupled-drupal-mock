// Decides what is left out of a snapshot once its types are read: whole types, and resources that are published and that
// a visitor still does not read, or unpublished and under no rule for who reads them. The parts of unpublished content that
// stays are kept with it. It changes no resource, which is the work of document.ts.
import type { Access, Resource } from 'decoupled-drupal-mock'
import { unreadPhantoms } from '../phantom.ts'
import { findDraftParts, visitorReads } from './draft-parts.ts'
import type { JudgedType, Standing } from './draft-parts.ts'
import { idOf } from './keys.ts'
import { decideType, fieldsOf } from './policy.ts'
import type { Policy, TypeDecision } from './policy.ts'
import { canBeUnpublished, draftReason, isUnpublished } from './unpublished.ts'
import type { DraftReason } from './unpublished.ts'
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
  /** How many are unpublished, and no visitor reads. */
  unpublished: number
  /** How many are left out of a type that stays as they are published and hidden, and as they are unpublished. */
  hidden: number
  drafts: number
  /** How many unpublished ones are left out as no rule covers their type, and as a module decides who reads a node. */
  uncovered: number
  nodeAccess: number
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
  /** The published parts that a visitor does not read and that stay with the unpublished content they belong to. */
  draftParts: Set<string>
  /** What was read of each type. */
  counts: Map<string, TypeCounts>
  /** The parts of content that stay and that nothing points at. */
  parts: Unreferenced
}

/** What is known before anything is read. */
export const noDrops = (): Drops => ({ decisions: new Map(), hidden: new Set(), drafts: new Set(), draftParts: new Set(), counts: new Map(), parts: { unreferenced: new Set(), revisions: new Set() } })

/** Whether a resource is a file that the site only serves to those it checks. */
const isPrivateFile = ({ type, attributes }: Resource): boolean => type === 'file--file' && !!(attributes?.uri as { value?: string } | undefined)?.value?.startsWith('private:')

/**
 * What is known of each resource of a type. A visitor reads it when they do in any language. It is unpublished when each
 * copy says so. An entity that JSON:API gives to nobody was not read, so it does not count.
 */
const standingsOf = (type: string, languages: LanguageRead[]): Map<string, Standing> => {
  const standings = new Map<string, Standing>()
  for (const { resources, access } of languages) {
    const reads = visitorReads(access[type])
    const unread = unreadPhantoms(access[type])
    for (const resource of resources[type] ?? []) {
      const { id } = resource
      if (unread.has(id)) continue
      const { visible: before, unpublished } = standings.get(id) ?? { visible: false, unpublished: true }
      standings.set(id, { visible: before || reads(id), unpublished: unpublished && isUnpublished(resource), privateFile: isPrivateFile(resource) })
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

/** What is known of the site beside what was read of it. */
export interface SiteFacts {
  /** Whether a type is configuration. Its `status` says that it is turned on, and not that it is published. */
  isConfig: (type: string) => boolean
  /** The projects on the site that decide who reads a node. */
  nodeAccess: readonly string[]
  /** The types that are parts of others, from `childTypes`. */
  children: ReadonlySet<string>
}

const noCounts = (): Omit<TypeCounts, 'read' | 'visible' | 'unpublished'> => ({ hidden: 0, drafts: 0, uncovered: 0, nodeAccess: 0, unread: 0, private: 0, unreferenced: 0, revisions: 0 })

/** A type as it was read, before it is known which of its resources stay. */
interface ReadType extends JudgedType { count: TypeCounts }

/** Decides on a type by what was read of it. */
const judgeType = (policy: Policy, languages: LanguageRead[], isConfig: SiteFacts['isConfig'], type: string): ReadType => {
  const held = standingsOf(type, languages)
  const standings = [...held.values()]
  const fields = fieldsOf(languages.flatMap(({ resources }) => resources[type] ?? []))
  const known = decideType(policy, type, { read: 0, visible: 0, unpublished: 0, fields })
  const publishes = canBeUnpublished(type) && known.kind !== 'user' && !isConfig(type)
  const count: TypeCounts = {
    read: standings.length,
    visible: standings.filter(({ visible }) => visible).length,
    unpublished: publishes ? standings.filter(({ visible, unpublished }) => unpublished && !visible).length : 0,
    ...noCounts(),
  }
  return { held, publishes, count, decision: decideType(policy, type, { ...count, fields }) }
}

/**
 * Decides what is left out.
 *
 * @param policy - The rules.
 * @param languages - What was read, in each language.
 * @param site - What else is known of the site.
 * @param types - The types to decide on. Every one that was read by default.
 */
export const findDrops = (policy: Policy, languages: LanguageRead[], { isConfig, nodeAccess, children }: SiteFacts, types = new Set(languages.flatMap(({ resources }) => Object.keys(resources)))): Drops => {
  const drops = noDrops()
  const { decisions, hidden, drafts, counts } = drops
  const judged = new Map([...types].map((type) => [type, judgeType(policy, languages, isConfig, type)]))
  /** Why the unpublished resources of a type are left out, or nothing where they stay. */
  const reasonFor = (type: string, { action }: TypeDecision): DraftReason | undefined => action === 'permitted' ? draftReason(policy, type, nodeAccess) : 'drafts'
  const keepsDrafts = (type: string): boolean => {
    const { decision, publishes } = judged.get(type) ?? {}
    return !!publishes && policy.unpublished !== 'drop' && (decision!.action === 'keep' || !reasonFor(type, decision!))
  }
  const draftParts = findDraftParts({ languages, judged, children, keepsDrafts })
  drops.draftParts = draftParts
  for (const [type, { held, publishes, count, decision: read }] of judged) {
    const hasParts = read.action === 'drop' && [...held.keys()].some((id) => draftParts.has(idOf({ type, id })))
    const decision: TypeDecision = hasParts ? { ...read, action: 'permitted', by: 'parts' } : read
    counts.set(type, count)
    decisions.set(type, decision)
    if (decision.action !== 'seen' && decision.action !== 'permitted') continue
    // Under `permitted` an unpublished one stays where a rule says who reads it. A type that stays for some parts alone
    // loses all the rest, as it would without them.
    const reason = reasonFor(type, decision) ?? (hasParts ? 'drafts' : undefined)
    for (const [id, { visible, unpublished, privateFile }] of held) {
      const key = idOf({ type, id })
      if (privateFile) {
        hidden.add(key)
        count.private++
        continue
      }
      if (visible || draftParts.has(key)) continue
      const isDraft = unpublished && publishes
      if (!reason && isDraft) {
        drafts.add(key)
        continue
      }
      hidden.add(key)
      count[isDraft ? reason! : 'hidden']++
    }
    // Nothing tells whether one of these may stay, so its type decides, and only `keep` keeps what no visitor reads.
    for (const id of unreadOf(type, languages, held)) {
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
