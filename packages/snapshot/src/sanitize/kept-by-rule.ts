// Lists what the config's own rules keep of a snapshot, for the report. It gives names and counts, and no value.
import type { Resource } from 'decoupled-drupal-mock'
import { isFields } from './document.ts'
import type { Findings } from './findings.ts'
import { idOf } from './keys.ts'
import { printed } from './looks.ts'
import type { SweepRules } from './sweep-body.ts'

/** The names of the properties a value has, or the items of a list do. */
const propertiesOf = (value: unknown): string[] => [value].flat().flatMap((item) => isFields(item) ? Object.keys(item) : [])

/**
 * Finds the fields and the properties that a rule of the config keeps, by type and field, with how many resources have
 * each.
 *
 * @param kept - The resources as they are written.
 * @param keeps - Whether a rule keeps a field, or one property of it.
 */
export const keptByRule = (kept: Resource[], keeps: SweepRules['keeps']): Findings['keptByRule'] => {
  const fields = new Map<string, Set<string>>()
  for (const resource of kept) {
    const add = (name: string): void => { fields.set(name, (fields.get(name) ?? new Set()).add(idOf(resource))) }
    for (const field of Object.keys({ ...resource.attributes, ...resource.relationships })) {
      if (keeps(resource.type, field)) add(`${resource.type}.${field}`)
      else for (const property of propertiesOf(resource.attributes?.[field])) if (keeps(resource.type, field, property)) add(`${resource.type}.${field}.${printed(property)}`)
    }
  }
  return new Map([...fields].map(([name, ids]) => [name, ids.size]))
}
