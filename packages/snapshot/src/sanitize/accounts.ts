// Finds the accounts that resources refer to. It reads references alone, and no value of an account.
import type { Resource, ResourceIdentifier } from 'decoupled-drupal-mock'

const targetsOf = (resource: Resource): ResourceIdentifier[] => Object.values(resource.relationships ?? {}).flatMap(({ data }) => data ?? [])

/**
 * The accounts that something other than an account refers to. What accounts say of each other does not count, as the
 * friends of one author could be the whole site.
 *
 * @param resources - The resources that are kept.
 * @param isAccount - Whether a type holds accounts.
 * @returns Each account's id, with its internal id where a reference has it.
 */
export const mentionedAccounts = (resources: Iterable<Resource>, isAccount: (type: string) => boolean): Map<string, string | undefined> => {
  const found = new Map<string, string | undefined>()
  for (const resource of resources) {
    if (isAccount(resource.type)) continue
    for (const { type, id, meta } of targetsOf(resource)) {
      if (!isAccount(type) || id === 'missing' || id === 'virtual') continue
      const uid = meta?.drupal_internal__target_id
      found.set(id, uid === undefined || uid === null ? found.get(id) : String(uid))
    }
  }
  return found
}

/**
 * The files that nothing refers to once the references of some resources were emptied, such as the pictures of accounts.
 *
 * @param emptied - The ids of the files those references named.
 * @param resources - The resources as they are written.
 */
export const unusedFiles = (emptied: ReadonlySet<string>, resources: Iterable<Resource>): Set<string> => {
  const unused = new Set(emptied)
  for (const resource of resources) for (const { id } of targetsOf(resource)) unused.delete(id)
  return unused
}
