// Finds the parts of content that nothing in a snapshot refers to, and those that are held at another revision than the
// one that is referred to. A visitor can read both, and they can hold a text that was removed or is not published yet.
// It reads references alone, and gives ids that must not be written or printed.
import type { Resource, ResourceIdentifier } from 'decoupled-drupal-mock'
import type { Drops } from './drops.ts'
import { idOf } from './keys.ts'
import { plainName } from './names.ts'
import { configFieldRule } from './policy.ts'
import type { FieldAction, Policy } from './policy.ts'
import { emptiesLink } from './replace.ts'
import { mapLeaves } from './value-forms.ts'

/** What is found, by the ids that `idOf` gives. No resource is in both. */
export interface Unreferenced {
  /** What nothing refers to, or only something that is in here itself. */
  unreferenced: Set<string>
  /** What is only referred to at a revision that is not the one that is held. */
  revisions: Set<string>
}

/** What a resource refers to through its relationships. */
export const targetsOf = ({ relationships }: Resource): ResourceIdentifier[] => Object.values(relationships ?? {}).flatMap(({ data }) => data ?? [])

/** Every UUID in a text. */
export const UUID = /[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}/gi

/**
 * The types whose resources are parts of others, as a paragraph is. Something refers to one at a revision, which is what
 * Entity Reference Revisions does, or its resources have a `parent_id` and a `parent_type`. A type with a `path` has a page
 * of its own, and is none.
 *
 * @param resources - Every resource that was read, with those of the types that are left out.
 */
export const childTypes = (resources: Iterable<Resource>): Set<string> => {
  const parts = new Set<string>()
  const paged = new Set<string>()
  for (const resource of resources) {
    const names = new Set(Object.keys(resource.attributes ?? {}).map(plainName))
    if (names.has('path')) paged.add(resource.type)
    if (names.has('parent_id') && names.has('parent_type')) parts.add(resource.type)
    for (const { type, meta } of targetsOf(resource)) if (Object.hasOwn(meta ?? {}, 'target_revision_id')) parts.add(type)
  }
  return new Set([...parts].filter((type) => !paged.has(type)))
}

/** The revision that is held of a resource. */
const revisionOf = ({ attributes }: Resource): string | undefined => {
  const revision = attributes?.drupal_internal__revision_id ?? attributes?.drupal_internal__vid
  return revision === undefined ? undefined : String(revision)
}

/**
 * Finds the parts that nothing points at. It starts from the content that is no part, and follows what that refers to.
 *
 * @param resources - The resources that are kept, in each language.
 * @param children - The types that are parts, from `childTypes`.
 * @param holds - Whether a part stays by itself, such as one of a type that is kept whole. What it refers to stays, even when nothing refers to it.
 */
export const findUnreferenced = (resources: Iterable<Resource>, children: ReadonlySet<string>, holds: (part: Resource) => boolean = () => false): Unreferenced => {
  const copies = new Map<string, Resource[]>()
  /** The parts by their UUID, for a field that has one in its value. */
  const byUuid = new Map<string, string>()
  const next: Resource[] = []
  for (const resource of resources) {
    const isPart = children.has(resource.type)
    if (isPart) {
      const key = idOf(resource)
      copies.set(key, [...copies.get(key) ?? [], resource])
      byUuid.set(resource.id.toLowerCase(), key)
    }
    if (!isPart || holds(resource)) next.push(resource)
  }
  /** The revisions each part is referred to at. One without a revision leads to the one that is held. */
  const pointed = new Map<string, Set<string | undefined>>()
  const point = (key: string, revision: string | undefined): void => {
    const known = pointed.get(key)
    if (known) known.add(revision)
    else {
      pointed.set(key, new Set([revision]))
      next.push(...copies.get(key) ?? [])
    }
  }
  for (let resource = next.pop(); resource; resource = next.pop()) {
    for (const target of targetsOf(resource)) if (children.has(target.type)) point(idOf(target), target.meta?.target_revision_id === undefined || target.meta.target_revision_id === null ? undefined : String(target.meta.target_revision_id))
    for (const [uuid] of byUuid.size ? JSON.stringify(resource.attributes ?? {}).matchAll(UUID) : []) {
      const key = byUuid.get(uuid.toLowerCase())
      if (key) point(key, undefined)
    }
  }
  const found: Unreferenced = { unreferenced: new Set(), revisions: new Set() }
  for (const [key, held] of copies) {
    const at = pointed.get(key)
    const revisions = held.map(revisionOf)
    if (!at) found.unreferenced.add(key)
    else if (!at.has(undefined) && !revisions.some((revision) => revision === undefined || at.has(revision))) found.revisions.add(key)
  }
  return found
}

/**
 * Makes what gives a resource with the references alone that it still has once the config's rules for whole fields are
 * applied. It is only to be read for them. The resource itself stays as it is, as its values are looked for later.
 */
const referencesLeft = (policy: Policy): ((resource: Resource) => Resource) => {
  const actions = new Map<string, FieldAction | undefined>()
  const actionOf = (type: string, field: string): FieldAction | undefined => {
    const name = `${type}.${field}`
    if (!actions.has(name)) actions.set(name, configFieldRule(policy, type, field)?.action)
    return actions.get(name)
  }
  /** What stays of a value that is replaced is what no made-up one fits, such as a link to an entity. */
  const left = (field: string, value: unknown, action: FieldAction | undefined): unknown => action === undefined || action === 'keep' ? value : action === 'null' ? null : mapLeaves(value, { field }, (leaf) => leaf.form === 'fixed' ? leaf.value : null)
  return (resource) => {
    const { type, attributes, relationships } = resource
    return {
      ...resource,
      attributes: Object.fromEntries(Object.entries(attributes ?? {}).map(([field, value]) => [field, left(field, value, actionOf(type, field))])),
      relationships: Object.fromEntries(Object.entries(relationships ?? {}).filter(([field]) => !emptiesLink(actionOf(type, field)))),
    }
  }
}

/** What the parts are left out by. */
export interface PartRules {
  policy: Policy
  /** What is left out so far. The parts that go are added to it, and the ones that stay are named in it. */
  drops: Drops
  /** The types that are parts, from `childTypes`. */
  children: ReadonlySet<string>
  /** Gives the resources that are kept, in each language. */
  kept: () => Resource[]
  /** Whether a type is kept whole. */
  isWhole: (type: string) => boolean
  /** Takes what is left out of the kept resources, and the accounts that only it referred to. */
  settle: () => void
  /** Told how many there are, on a site that has any. */
  log: (line: string) => void
}

/**
 * Leaves out the parts that nothing points at, where the policy says so. That can leave another part or an account with
 * nothing that refers to it, so it looks again until all that is left stays.
 *
 * @param rules - What it goes by.
 */
export const leaveOutParts = ({ policy, drops, children, kept, isWhole, settle, log }: PartRules): void => {
  const gone = { unreferenced: 0, revisions: 0 }
  const pointing = (): Resource[] => policy.fields.length ? kept().map(referencesLeft(policy)) : kept()
  const leaveOut = (keys: Set<string>, reason: keyof typeof gone): void => {
    for (const key of keys) {
      const type = key.slice(0, key.indexOf(':'))
      if (isWhole(type)) continue
      drops.hidden.add(key)
      const count = drops.counts.get(type)!
      count[reason]++
      if (drops.drafts.has(key)) count.unpublished--
      gone[reason]++
    }
  }
  /**
   * The parts that were kept for a draft and that nothing leads to any more. They go with what led to them, whatever the
   * setting is. A draft can itself be a part that nothing refers to. It leads to its own parts as long as it stays.
   */
  const ledToByNone = (): Set<string> => {
    if (!drops.draftParts.size) return new Set()
    const { unreferenced } = findUnreferenced(pointing(), children, (part) => !drops.draftParts.has(idOf(part)))
    return new Set([...unreferenced].filter((key) => drops.draftParts.has(key)))
  }
  for (let before = -1; before < gone.unreferenced + gone.revisions;) {
    before = gone.unreferenced + gone.revisions
    const { unreferenced, revisions } = findUnreferenced(pointing(), children, ({ type }) => isWhole(type))
    leaveOut(policy.unreferenced === 'drop' ? unreferenced : ledToByNone(), 'unreferenced')
    if (policy.unreferencedRevisions === 'drop') leaveOut(revisions, 'revisions')
    if (before < gone.unreferenced + gone.revisions) settle()
  }
  drops.parts = findUnreferenced(pointing(), children)
  const became = (reason: keyof typeof gone): string => `${gone[reason] ? `${gone[reason]} left out, ` : ''}${drops.parts[reason].size} kept`
  if (children.size) log(`Parts of content that nothing kept refers to: ${became('unreferenced')}. At another revision than the one that is referred to: ${became('revisions')}.`)
}
