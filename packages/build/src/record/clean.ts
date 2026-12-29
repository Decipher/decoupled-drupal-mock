/**
 * Cleans everything a snapshot holds: what is dropped goes, and the values the rules name are replaced. Each JSON body
 * passes here on its way to a file, so a new kind of route needs nothing of its own. It logs types, fields and counts,
 * and never a value.
 */

import type { Access, Recorded, Resource, ResourceIdentifier } from 'decoupled-drupal-mock'
import { unusedFiles } from '../sanitize/accounts.ts'
import { cleanBody, eachResource, isAboutDropped } from '../sanitize/document.ts'
import { pruneAccess } from '../sanitize/drops.ts'
import type { Drops } from '../sanitize/drops.ts'
import { storageTypes } from '../sanitize/field-rules.ts'
import { stableKeys } from '../sanitize/keys.ts'
import { decideType, fieldsOf } from '../sanitize/policy.ts'
import type { Policy } from '../sanitize/policy.ts'
import { replaceValues } from '../sanitize/replace.ts'
import type { Replacements } from '../sanitize/replace.ts'
import type { RecordContext } from './context.ts'
import { HIDDEN_FIELDS } from './hidden-fields.ts'

/** The rules a snapshot is cleaned by. */
export interface CleanRules {
  policy: Policy
  /** What was decided of each type that was read. */
  decisions: Drops['decisions']
  /** Whether a resource is left out. */
  isDropped: (target: ResourceIdentifier) => boolean
  /** Whether a resource is a configuration entity. */
  isConfig: (resource: Resource) => boolean
}

/** Decides on the types that only an answer holds, such as a cart's. A visitor got that answer, so none is hidden. */
const decideRest = ({ policy, decisions }: CleanRules, resources: Resource[]): void => {
  const rest = new Map<string, Resource[]>()
  for (const resource of resources) {
    if (decisions.has(resource.type)) continue
    const list = rest.get(resource.type) ?? []
    list.push(resource)
    rest.set(resource.type, list)
  }
  for (const [type, list] of rest) decisions.set(type, decideType(policy, type, { read: list.length, visible: list.length, unpublished: 0, fields: fieldsOf(list) }))
}

/** What was done, in counts. */
const tally = () => {
  const taken = { resource: 0, reference: 0 }
  /** The values replaced of each type and field: in the resources, and in the answers that repeat them. */
  const values = new Map<string, [own: number, repeated: number]>()
  const total = (index: 0 | 1): number => [...values.values()].reduce((sum, counts) => sum + counts[index], 0)
  return {
    dropped: (what: keyof typeof taken): void => { taken[what]++ },
    replaced: (name: string, own: boolean): void => {
      const counts = values.get(name) ?? [0, 0]
      counts[own ? 0 : 1]++
      values.set(name, counts)
    },
    lines: (): string[] => [
      `Taken out of the files: ${taken.resource} copies of resources, and ${taken.reference} references to one that is left out`,
      `Values replaced: ${total(0)} in resources, and ${total(1)} where recorded answers repeat them`,
      ...[...values.keys()].sort().map((name) => `  ${name}: ${values.get(name)!.join(' and ')}`),
    ],
  }
}

/** The types of `filters.json.gz` that stay, in the part for hidden fields too. */
const prunedFilters = (filters: Record<string, unknown>, isLeft: (type: string) => boolean): Record<string, unknown> => Object.fromEntries(
  Object.entries(filters).filter(([type]) => !isLeft(type)).map(([type, found]) => [type, type === HIDDEN_FIELDS ? prunedFilters(found as Record<string, unknown>, isLeft) : found]),
)

/**
 * Cleans every JSON body a snapshot holds.
 *
 * @param context - The recording, once all but its files is read.
 * @param rules - What is dropped, and what the values are replaced by.
 * @returns The ids of the files that nothing refers to any more, as an account's picture. They are not fetched.
 */
export const cleanSnapshot = ({ snapshot, log }: Pick<RecordContext, 'snapshot' | 'log'>, rules: CleanRules): Set<string> => {
  const { policy, decisions, isDropped, isConfig } = rules
  const resources: Resource[] = []
  snapshot.revise((_, body) => {
    eachResource(body, (resource) => { resources.push(resource) })
    return body
  })
  decideRest(rules, resources)
  const kindOf: Replacements['kindOf'] = (type) => decisions.get(type)?.kind
  const replacements: Replacements = { policy, kindOf, keyOf: stableKeys(resources, (type) => kindOf(type) === 'user'), storageOf: storageTypes(resources), isConfig }
  if (!replacements.storageOf) log('No field storage was read, so fields are known by their names alone and not by their types.')
  const isLeft = (type: string): boolean => decisions.get(type)?.action === 'drop'
  const { dropped, replaced, lines } = tally()
  const emptied = new Set<string>()
  const written: unknown[] = []
  const clean = (body: unknown, own: boolean): unknown => cleanBody(body, { isDropped, dropped, change: (given) => {
    const { resource, changes } = replaceValues(given, replacements)
    // The changes hold the originals, so only the names of their fields leave this function. The search for the originals
    // in the rest of the snapshot is to start from them, and to pass over configuration, which `isConfig` tells.
    for (const { field, paths = [field] } of changes) {
      for (const path of paths) replaced(`${given.type}.${path}`, own)
      for (const { type, id } of [given.relationships?.[field]?.data ?? []].flat()) if (type === 'file--file') emptied.add(id)
    }
    return resource
  } })
  const stays = ({ body }: Recorded): boolean => !isAboutDropped(body, isDropped)
  snapshot.revise((file, body) => {
    if (file.startsWith('access/')) return pruneAccess(body as Record<string, Access>, (type, id) => id === undefined ? isLeft(type) : isDropped({ type, id }))
    if (file === 'filters.json.gz') return prunedFilters(body as Record<string, unknown>, isLeft)
    if (file === 'recorded/routes.json.gz') return clean(Object.fromEntries(Object.entries(body as Record<string, Recorded>).filter(([, answer]) => stays(answer))), false)
    // A request stays when its answer was about more than what is dropped, with the rest of that answer.
    if (file === 'reads.json.gz') return clean((body as Recorded[]).filter(stays), false)
    const own = file.startsWith('resources/')
    const cleaned = clean(body, own)
    if (own) written.push(cleaned)
    return Array.isArray(cleaned) && !cleaned.length ? undefined : cleaned
  })
  for (const line of lines()) log(line)
  const kept: Resource[] = []
  eachResource(written, (resource) => { kept.push(resource) })
  return unusedFiles(emptied, kept)
}
