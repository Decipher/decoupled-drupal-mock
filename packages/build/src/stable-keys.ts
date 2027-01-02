// What names an entity across installs of the same site: its internal id, or its machine name for configuration.
// UUIDs are made fresh by each install, so a site built twice has the same content under other UUIDs.

/** The attributes that may name an entity, with the one to use first. */
export const STABLE_KEYS = ['drupal_internal__nid', 'drupal_internal__tid', 'drupal_internal__mid', 'drupal_internal__uid', 'drupal_internal__fid', 'drupal_internal__id', 'drupal_internal__name', 'drupal_internal__type', 'drupal_internal__vid', 'drupal_internal__format']

/** What JSON:API puts before the name of the id key of an entity type, and of its revision key. */
const PREFIX = 'drupal_internal__'

/** The attributes with that prefix that are no id: the number of a revision, and the UUID where a type has that for its id. */
const NO_ID = ['drupal_internal__revision_id', 'drupal_internal__uuid']

/**
 * What names an entity in any install, from its attributes. An entity type can call its id key anything, so one that the
 * list does not have is taken when no other attribute could be the id. A `vid` is the machine name of a vocabulary, and
 * anywhere else the number of a revision.
 *
 * @param attributes - The attributes of a resource.
 * @returns The internal id or machine name, or nothing when the attributes do not have it.
 */
export const stableKeyOf = (attributes: Record<string, unknown> = {}): string | undefined => {
  const isId = (key: string): boolean => attributes[key] !== undefined && attributes[key] !== null && !(key === 'drupal_internal__vid' && typeof attributes[key] === 'number')
  const known = STABLE_KEYS.find(isId)
  if (known) return String(attributes[known])
  const others = Object.keys(attributes).filter((key) => key.startsWith(PREFIX) && !NO_ID.includes(key) && isId(key))
  return others.length === 1 ? String(attributes[others[0]!]) : undefined
}
