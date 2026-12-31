import type { Access } from 'decoupled-drupal-mock'

/** The phantoms of a type that the reader of an access gets nothing of. One that it reads is in its `visible`. */
export const unreadPhantoms = ({ phantom, visible }: Access = {}): Set<string> => {
  const read = new Set(visible)
  return new Set(phantom?.filter((id) => !read.has(id)))
}

/** A config entity's array as JSON:API's attributes: `id` is `drupal_internal__id`, `uuid` and `_core` are not attributes. */
const attributesOf = (entity: Record<string, unknown>): Record<string, unknown> => {
  const { uuid: _uuid, _core, id, ...rest } = entity
  return { ...rest, ...(id !== undefined ? { drupal_internal__id: id } : {}) }
}

/**
 * Reads the entities JSON:API refuses every user, from the site itself. The entity type is the one JSON:API gives the
 * resource type, as a module can name a resource type apart from it: Commerce API's `store-type` is `commerce_store_type`.
 *
 * Config entities only: a content entity's array holds its fields as lists of values, which is not JSON:API's shape.
 *
 * @param drush - Runs a PHP script on the site and returns what it prints.
 * @returns The reader of an entity's attributes, by its resource type and UUID.
 */
export const phantomReader = (drush: (script: string, task: string) => string) => async (type: string, uuid: string): Promise<Record<string, unknown> | undefined> => {
  // Both reach PHP inside a string, and the UUID comes from a response: anything else is not an entity to ask for.
  if (!/^[a-z][a-z0-9_-]*$/.test(type) || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(uuid)) return undefined
  const entity = JSON.parse(drush(`$t = \\Drupal::service('jsonapi.resource_type.repository')->getByTypeName('${type}'); $e = $t ? \\Drupal::service('entity.repository')->loadEntityByUuid($t->getEntityTypeId(), '${uuid}') : null; print json_encode($e instanceof \\Drupal\\Core\\Config\\Entity\\ConfigEntityInterface ? $e->toArray() : null);`, `reading ${type} ${uuid}, which JSON:API refuses every user`) || 'null') as Record<string, unknown> | null
  return entity ? attributesOf(entity) : undefined
}
