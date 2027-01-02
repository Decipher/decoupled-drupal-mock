// Finds the parts of unpublished content, such as the paragraphs of a draft. They are published themselves, and a visitor
// does not read them on account of what they belong to. It reads references, `status` and what a visitor may read, and
// gives ids that must not be written or printed.
import type { Access, Resource } from 'decoupled-drupal-mock'
import type { LanguageRead } from './drops.ts'
import { idOf } from './keys.ts'
import type { TypeDecision } from './policy.ts'
import { isUnpublished } from './unpublished.ts'
import { targetsOf } from './unreferenced.ts'

/** What the languages say of one resource together. */
export interface Standing { visible: boolean, unpublished: boolean, privateFile: boolean }

/** What is known of a type once it is read. */
export interface JudgedType {
  decision: TypeDecision
  /** The resources that were read, by their ids. */
  held: ReadonlyMap<string, Standing>
  /** Whether the `status` of its resources says that they are published. That of accounts, files and configuration does not. */
  publishes: boolean
}

export interface DraftPartRules {
  languages: LanguageRead[]
  judged: ReadonlyMap<string, JudgedType>
  /** The types that are parts, from `childTypes`. */
  children: ReadonlySet<string>
  /** Whether the unpublished resources of a type stay. */
  keepsDrafts: (type: string) => boolean
}

/** Tells which resources of a type a visitor reads in one language. */
export const visitorReads = ({ forbidden, visible }: Access = {}): (id: string) => boolean => {
  const seen = visible && new Set(visible)
  return (id) => !forbidden && (!seen || seen.has(id))
}

/** Whether a type would leave a resource out for no other reason than that a visitor does not read it. */
const leavesOutHidden = ({ decision: { action, by }, publishes }: JudgedType): boolean => publishes && (action === 'permitted' || (action === 'drop' && by === 'fallback'))

/**
 * The types that hide themselves, as a permission for one type of paragraph does. Something that a visitor reads refers to
 * a published one that they do not read, and they read none of the type.
 */
const hidesItself = ({ held }: JudgedType, isShown: (id: string) => boolean): boolean =>
  ![...held.values()].some(({ visible }) => visible) && [...held].some(([id, { unpublished }]) => !unpublished && isShown(id))

/**
 * Finds the parts that are hidden from a visitor and that belong to unpublished content that stays. It starts from each
 * unpublished copy that a visitor does not read, and follows relationships from part to part. It never goes on through
 * anything else, as a page that a draft links to is hidden for a reason of its own. A part is not taken when something that
 * a visitor reads refers to it as well, since that did not make it readable.
 *
 * @param rules - What it goes by.
 * @returns The parts, as `idOf` names them.
 */
export const findDraftParts = ({ languages, judged, children, keepsDrafts }: DraftPartRules): Set<string> => {
  /** The copies of each part that a visitor does not read. One that they read in another language can have some. */
  const copies = new Map<string, Resource[]>()
  /** What a resource that a visitor reads refers to. */
  const shown = new Set<string>()
  const next: Resource[] = []
  for (const { resources, access } of languages) {
    for (const [type, list] of Object.entries(resources)) {
      const reads = visitorReads(access[type])
      const starts = keepsDrafts(type)
      for (const resource of list) {
        if (reads(resource.id)) {
          for (const target of targetsOf(resource)) shown.add(idOf(target))
          continue
        }
        if (children.has(type)) copies.set(idOf(resource), [...copies.get(idOf(resource)) ?? [], resource])
        if (starts && isUnpublished(resource)) next.push(resource)
      }
    }
  }
  const closed = new Set([...children].filter((type) => judged.has(type) && hidesItself(judged.get(type)!, (id) => shown.has(idOf({ type, id })))))

  const found = new Set<string>()
  const met = new Set<string>()
  for (let resource = next.pop(); resource; resource = next.pop()) {
    for (const target of targetsOf(resource)) {
      const key = idOf(target)
      const type = judged.get(target.type)
      const standing = type?.held.get(target.id)
      if (met.has(key) || !children.has(target.type) || !type || !standing || standing.unpublished) continue
      met.add(key)
      // One of a type that is kept whole stays without this, and leads to its own parts.
      if (type.decision.action !== 'keep') {
        if (!leavesOutHidden(type)) continue
        // One that a visitor reads in another language stays without this. Its copy in the language of the draft leads on.
        if (!standing.visible) {
          if (shown.has(key) || closed.has(target.type)) continue
          found.add(key)
        }
      }
      next.push(...(copies.get(key) ?? []).filter((copy) => !standing.visible || !isUnpublished(copy)))
    }
  }
  return found
}
