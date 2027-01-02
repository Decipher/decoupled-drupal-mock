// Finds the key that every replacement of a resource is made from. It must not use a value that gets replaced.
import type { Resource, ResourceIdentifier } from 'decoupled-drupal-mock'
import { STABLE_KEYS } from '../stable-keys.ts'

/** The ones of the list, and a comment's own id. Another key here would change what a site's values are replaced by. */
const KEYS = [...STABLE_KEYS, 'drupal_internal__cid']

/** A resource, or a reference to one, as one string. */
export const idOf = ({ type, id }: ResourceIdentifier): string => `${type}:${id}`

/**
 * Finds the stable key of each resource: its internal id or machine name, or its UUID when it has neither.
 *
 * One resource is read more than once, and a visitor gets an account without its id. So the key is looked up by UUID
 * among all copies. An account that no copy has the id of takes it from a relationship to it.
 *
 * @param resources - Every resource of the snapshot, in each copy that was read.
 * @param isAccount - Whether a type holds accounts.
 * @returns The key of a resource.
 */
export const stableKeys = (resources: Iterable<Resource>, isAccount: (type: string) => boolean): (resource: ResourceIdentifier) => string => {
  const own = new Map<string, string>()
  const linked = new Map<string, string>()
  for (const resource of resources) {
    const name = KEYS.find((key) => resource.attributes?.[key] !== undefined && resource.attributes[key] !== null)
    if (name) own.set(idOf(resource), String(resource.attributes![name]))
    for (const { data } of Object.values(resource.relationships ?? {})) {
      for (const target of [data ?? []].flat()) {
        const id = target.meta?.drupal_internal__target_id
        if (id !== undefined && id !== null && isAccount(target.type)) linked.set(idOf(target), String(id))
      }
    }
  }
  return (resource) => own.get(idOf(resource)) ?? linked.get(idOf(resource)) ?? resource.id
}
