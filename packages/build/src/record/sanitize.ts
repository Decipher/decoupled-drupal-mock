/**
 * Applies the rules of `sanitize/` to a whole recording, at one point: once everything is read, and before a file is
 * written. Every JSON body the snapshot holds passes here, so a new kind of route needs nothing of its own. It logs
 * types, fields and counts, and never a value.
 */

import type { Resource } from 'decoupled-drupal-mock'
import { eachResource, mapResources } from '../sanitize/document.ts'
import { storageTypes } from '../sanitize/field-rules.ts'
import { stableKeys } from '../sanitize/keys.ts'
import { decideType, fieldsOf } from '../sanitize/policy.ts'
import type { Policy, TypeDecision } from '../sanitize/policy.ts'
import { replaceValues } from '../sanitize/replace.ts'
import type { RecordContext } from './context.ts'

/** What each type is, from every copy of its resources. */
const decisionsOf = (policy: Policy, resources: Resource[]): Map<string, TypeDecision> => {
  const byType = new Map<string, Resource[]>()
  for (const resource of resources) {
    const list = byType.get(resource.type)
    if (list) list.push(resource)
    else byType.set(resource.type, [resource])
  }
  return new Map([...byType].map(([type, list]) => [type, decideType(policy, type, { read: list.length, visible: list.length, fields: fieldsOf(list) })]))
}

/**
 * Replaces the values that the rules name in everything the snapshot holds. A resource gets the same values wherever it
 * is, as they are made from its type and key.
 *
 * @param context - The recording, once all but its files is read.
 * @param policy - The rules.
 */
export const sanitizeSnapshot = ({ snapshot, log }: Pick<RecordContext, 'snapshot' | 'log'>, policy: Policy): void => {
  const resources: Resource[] = []
  snapshot.revise((_, body) => {
    eachResource(body, (resource) => { resources.push(resource) })
    return body
  })
  const decisions = decisionsOf(policy, resources)
  const kindOf = (type: string): TypeDecision['kind'] => decisions.get(type)?.kind
  const replacements = { policy, kindOf, keyOf: stableKeys(resources, (type) => kindOf(type) === 'user'), storageOf: storageTypes(resources) }
  if (!replacements.storageOf) log('No field storage was read, so fields are known by their names alone and not by their types.')
  /** How many values were replaced, by type and field: in the resources, and in the answers that repeat them. */
  const counts = new Map<string, [own: number, repeated: number]>()
  snapshot.revise((file, body) => mapResources(body, (given) => {
    const { resource, changes } = replaceValues(given, replacements)
    // The changes hold the originals, so only their fields leave this function. A search for the originals elsewhere
    // in the snapshot would start from them.
    for (const { field } of changes) {
      const name = `${given.type}.${field}`
      const count = counts.get(name) ?? counts.set(name, [0, 0]).get(name)!
      count[file.startsWith('resources/') ? 0 : 1]++
    }
    return resource
  }))
  log(`Values replaced: ${[...counts.values()].reduce((sum, [own]) => sum + own, 0)} in resources, and ${[...counts.values()].reduce((sum, [, repeated]) => sum + repeated, 0)} where recorded answers repeat them`)
  for (const name of [...counts.keys()].sort()) log(`  ${name}: ${counts.get(name)!.join(' and ')}`)
}
