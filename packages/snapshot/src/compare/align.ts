// Reads the files of a finished snapshot, and one snapshot in the terms of another: two installs of a site give the same
// entity other UUIDs. It must not write a file or send a request.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import type { Resource } from 'decoupled-drupal-mock'
import { ConfigError } from '../exit.ts'
import { stableKeyOf } from '../stable-keys.ts'

/**
 * Reads a JSON file of a snapshot. One that is not there is undefined. One that is there and cannot be read stops the
 * command, as half a snapshot would be compared as if it were the site. The error quotes nothing of the file.
 *
 * @param dir - The snapshot, or the folder of its recordings.
 * @param file - The file, by its path there.
 */
export const read = <T>(dir: string, file: string): T | undefined => {
  let bytes: Buffer
  try {
    bytes = readFileSync(join(dir, file))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
  try {
    return JSON.parse((file.endsWith('.gz') ? gunzipSync(bytes) : bytes).toString('utf8')) as T
  } catch {
    throw new ConfigError(`${join(dir, file)} cannot be read. Record it again, or get another copy.`)
  }
}

// When an install made or last touched an entity: another install's are its own, and say nothing about the change.
export const INSTALL_TIMES = ['created', 'changed', 'revision_created', 'revision_timestamp', 'content_translation_created', 'content_translation_changed', 'access', 'login']

const resourcesOf = (dir: string): Array<[string, Resource]> => {
  const out: Array<[string, Resource]> = []
  let langcodes: string[] = []
  try {
    langcodes = readdirSync(join(dir, 'resources'))
  } catch {
    return out
  }
  for (const langcode of langcodes) {
    for (const file of readdirSync(join(dir, 'resources', langcode))) for (const resource of read<Resource[]>(dir, `resources/${langcode}/${file}`) || []) out.push([langcode, resource])
  }
  return out
}

/** Names with the UUID that each leads to. A name that two entities share names neither, and is in `ambiguous`. */
interface Names { keys: Map<string, string>, ambiguous: Set<string> }

const namesOf = (named: Iterable<[string, string]>): Names => {
  const keys = new Map<string, string>()
  const ambiguous = new Set<string>()
  for (const [key, uuid] of named) {
    if (keys.has(key) && keys.get(key) !== uuid) ambiguous.add(key)
    else keys.set(key, uuid)
  }
  for (const key of ambiguous) keys.delete(key)
  return { keys, ambiguous }
}

/** What Drupal has the label of configuration under, as its type decides. A snapshot does not say which one it is. */
const LABELS = ['label', 'name', 'title']

/** The label of a resource that is configuration, which alone has `dependencies`. */
const configLabelOf = ({ attributes = {} }: Resource): string | undefined => 'dependencies' in attributes ? LABELS.map((key) => attributes[key]).find((label) => typeof label === 'string') as string | undefined : undefined

/** What names the entities of a build. */
interface Build extends Names {
  /** The UUID of each resource. */
  uuids: Set<string>
  /** The UUID of configuration by its label, in one language. */
  labels: Names['keys']
  /** The UUIDs that an internal id or a machine name leads to. */
  named: Set<string>
}

/** Each entity's UUID in a build, by what names it in any install: `type#id`, from its attributes or from a relationship to it. */
const buildOf = (dir: string): Build => {
  const named: Array<[string, string]> = []
  const labelled: Array<[string, string]> = []
  const uuids = new Set<string>()
  for (const [langcode, resource] of resourcesOf(dir)) {
    uuids.add(resource.id)
    const stable = stableKeyOf(resource.attributes)
    if (stable !== undefined) named.push([`${resource.type}#${stable}`, resource.id])
    const label = configLabelOf(resource)
    if (label !== undefined) labelled.push([`${resource.type}#${langcode}#${label}`, resource.id])
    for (const relationship of Object.values(resource.relationships || {}) as Array<{ data?: unknown }>) {
      for (const target of (Array.isArray(relationship.data) ? relationship.data : [relationship.data]) as Array<{ type?: string, id?: string, meta?: { drupal_internal__target_id?: unknown } } | null | undefined>) {
        const id = target?.meta?.drupal_internal__target_id
        if (target?.type && target.id && id !== undefined && id !== null) named.push([`${target.type}#${String(id)}`, target.id])
      }
    }
  }
  return { ...namesOf(named), uuids, labels: namesOf(labelled).keys, named: new Set(named.map(([, uuid]) => uuid)) }
}

/** The configuration that nothing but its label pairs, by its UUID in each build. One that two labels lead elsewhere is not paired. */
const pairedByLabel = (from: Build, to: Build): Array<[string, string]> => {
  const pairs = new Map<string, [string, string]>()
  for (const [label, uuid] of from.labels) {
    const target = to.labels.get(label)
    if (target && !from.named.has(uuid) && !to.named.has(target) && !to.uuids.has(uuid) && !from.uuids.has(target)) pairs.set(`${uuid} ${target}`, [uuid, target])
  }
  const times = new Map<string, number>()
  for (const uuid of [...pairs.values()].flat()) times.set(uuid, (times.get(uuid) ?? 0) + 1)
  return [...pairs.values()].filter((pair) => pair.every((uuid) => times.get(uuid) === 1))
}

/** How a variant is read in the terms of its baseline. */
export interface Alignment {
  /** Turns a value read from the variant into the baseline's terms. */
  align: (value: unknown) => unknown
  /** Whether an internal id is on several entities of a type in either build, so that it names none. */
  isShared: (type: string, id: unknown) => boolean
}

/**
 * A variant built from another install of the baseline's site, read as if it were the baseline's install: each
 * entity under the baseline's UUID, and the baseline's install times. A variant of the same install comes back as it
 * was, bar those times.
 *
 * @param base - The baseline's build directory.
 * @param variant - The variant's build directory.
 * @param byLabel - Whether configuration that has no internal id or machine name is matched by its label.
 */
export const alignmentOf = (base: string, variant: string, byLabel = false): Alignment => {
  const [old, now] = [buildOf(variant), buildOf(base)]
  const [{ keys: from, ambiguous: sharedFrom }, { keys: to, ambiguous: sharedTo }] = [old, now]
  const map = new Map<string, string>()
  // An entity can be named by more than one key, as where resources of two types have one UUID.
  const taken = new Map<string, Set<string>>()
  for (const [key, uuid] of from) {
    const target = to.get(key)
    if (target && target !== uuid) {
      map.set(uuid, target)
      taken.set(target, (taken.get(target) ?? new Set()).add(uuid))
    }
  }
  // Two entities claiming one UUID would merge: neither is mapped.
  for (const [uuid, target] of [...map]) if (taken.get(target)!.size > 1) map.delete(uuid)
  if (byLabel) for (const [uuid, target] of pairedByLabel(old, now)) map.set(uuid, target)
  const times = new Map<string, Record<string, unknown>>()
  for (const [langcode, resource] of resourcesOf(base)) {
    const attributes = (resource.attributes || {}) as Record<string, unknown>
    times.set(`${resource.type} ${resource.id} ${String(attributes.langcode ?? langcode)}`, Object.fromEntries(INSTALL_TIMES.filter((key) => key in attributes).map((key) => [key, attributes[key]])))
  }
  const pattern = map.size ? new RegExp([...map.keys()].join('|'), 'g') : undefined
  const settle = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(settle)
    if (!value || typeof value !== 'object') return value
    const object = Object.fromEntries(Object.entries(value).map(([key, item]) => [key, settle(item)])) as Record<string, unknown>
    const attributes = object.attributes as Record<string, unknown> | undefined
    if (typeof object.type === 'string' && typeof object.id === 'string' && attributes && typeof attributes === 'object') {
      const kept = times.get(`${object.type} ${object.id} ${String(attributes.langcode ?? '')}`)
      if (kept) object.attributes = { ...attributes, ...Object.fromEntries(Object.entries(kept).filter(([key]) => key in attributes)) }
    }
    return object
  }
  return {
    align: (value) => settle(pattern ? JSON.parse(JSON.stringify(value).replace(pattern, (uuid) => map.get(uuid)!)) : value),
    isShared: (type, id) => [sharedFrom, sharedTo].some((shared) => shared.has(`${type}#${String(id)}`)),
  }
}

/** What turns a value read from a variant into its baseline's terms, as `alignmentOf` has it. */
export const alignTo = (base: string, variant: string): Alignment['align'] => alignmentOf(base, variant).align
