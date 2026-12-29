// Finds the rules of a config that nothing on the site fits, so that a misspelt one is noticed. It reads the names of
// types and fields and no value.
import type { Resource } from 'decoupled-drupal-mock'
import { isFields } from './document.ts'
import { matches } from './names.ts'
import type { FieldRule, Policy } from './policy.ts'

/** Whether a value has a property, or an item of it does. */
const hasProperty = (value: unknown, property: string): boolean => {
  if (Array.isArray(value)) return value.some((item) => hasProperty(item, property))
  return isFields(value) && Object.keys(value).some((key) => matches(property, key))
}

const fitsResource = ({ field, property }: FieldRule, { attributes, relationships }: Resource): boolean =>
  Object.entries({ ...attributes, ...relationships }).some(([name, value]) => matches(field, name) && (property === undefined || hasProperty(value, property)))

/**
 * The rules that matched nothing, each as its key in the config.
 *
 * @param policy - The rules.
 * @param types - Every type the site has.
 * @param resources - Every resource that was read, as the site gave it.
 */
export const unusedRules = ({ types: typeRules, fields }: Policy, types: Iterable<string>, resources: Iterable<Resource>): string[] => {
  const known = [...types]
  const byType = new Map<string, Resource[]>()
  for (const resource of fields.length ? resources : []) {
    const list = byType.get(resource.type) ?? []
    list.push(resource)
    byType.set(resource.type, list)
  }
  const isUsed = (rule: FieldRule): boolean => [...new Set([...known, ...byType.keys()])].filter((type) => matches(rule.type, type)).some((type) => {
    // The fields of a type that nothing was read of are not known, so its rule is not called misspelt.
    const read = byType.get(type)
    return !read || read.some((resource) => fitsResource(rule, resource))
  })
  return [
    ...typeRules.filter(([pattern]) => !known.some((type) => matches(pattern, type))).map(([pattern]) => `sanitize.types.${pattern}`),
    ...fields.filter((rule) => !isUsed(rule)).map(({ rule }) => `sanitize.fields.${rule}`),
  ]
}
