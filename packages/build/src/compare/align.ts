// Reads the files of a finished snapshot, and one snapshot in the terms of another: two installs of a site give the same
// entity other UUIDs. It must not write a file or send a request.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import type { Resource } from 'decoupled-drupal-mock'
import { ConfigError } from '../exit.ts'
import { STABLE_KEYS } from '../stable-keys.ts'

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

/** Each entity's UUID in a build, by what names it in any install: `type#id`, from its attributes or from a relationship to it. `ambiguous` has the keys of several. */
const uuidsByKey = (dir: string): { keys: Map<string, string>, ambiguous: Set<string> } => {
  const keys = new Map<string, string>()
  const ambiguous = new Set<string>()
  // A key two entities share names neither.
  const name = (key: string, uuid: string): void => {
    if (keys.has(key) && keys.get(key) !== uuid) ambiguous.add(key)
    else keys.set(key, uuid)
  }
  for (const [, resource] of resourcesOf(dir)) {
    const attributes = (resource.attributes || {}) as Record<string, unknown>
    const stable = STABLE_KEYS.find((key) => attributes[key] !== undefined && attributes[key] !== null)
    if (stable) name(`${resource.type}#${String(attributes[stable])}`, resource.id)
    for (const relationship of Object.values(resource.relationships || {}) as Array<{ data?: unknown }>) {
      for (const target of (Array.isArray(relationship.data) ? relationship.data : [relationship.data]) as Array<{ type?: string, id?: string, meta?: { drupal_internal__target_id?: unknown } } | null | undefined>) {
        const id = target?.meta?.drupal_internal__target_id
        if (target?.type && target.id && id !== undefined && id !== null) name(`${target.type}#${String(id)}`, target.id)
      }
    }
  }
  for (const key of ambiguous) keys.delete(key)
  return { keys, ambiguous }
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
 */
export const alignmentOf = (base: string, variant: string): Alignment => {
  const [{ keys: from, ambiguous: sharedFrom }, { keys: to, ambiguous: sharedTo }] = [uuidsByKey(variant), uuidsByKey(base)]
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
