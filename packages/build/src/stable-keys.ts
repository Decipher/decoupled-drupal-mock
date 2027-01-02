// What names an entity across installs of the same site: its internal id, or its machine name for configuration.
// UUIDs are made fresh by each install, so a site built twice has the same content under other UUIDs.

/** The attributes that may name an entity, with the one to use first. */
export const STABLE_KEYS = ['drupal_internal__nid', 'drupal_internal__tid', 'drupal_internal__mid', 'drupal_internal__uid', 'drupal_internal__fid', 'drupal_internal__id', 'drupal_internal__name', 'drupal_internal__type', 'drupal_internal__vid', 'drupal_internal__format']
