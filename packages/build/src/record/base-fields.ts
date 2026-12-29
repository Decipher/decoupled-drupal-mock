/**
 * The base fields Drupal core gives each content entity type, by the names JSON:API uses. It is a table and sends nothing.
 *
 * Each row is read from the entity class's `baseFieldDefinitions()`, in Drupal 11.5's core. The fields every type has come
 * from `ContentEntityBase`, `EntityOwnerTrait`, `EntityPublishedTrait` and `RevisionLogEntityTrait`. `EntityFieldManager`
 * adds `default_langcode`, `revision_default` and `revision_translation_affected`. The names are the ones
 * `ResourceTypeRepository::getFields()` gives: an id is prefixed with `drupal_internal__` and a field called `type` with its
 * entity type. It gives `uuid` no name, so that one is left out.
 */

/** A type's fields, by what their column holds. A field that takes a path below it is with the text ones. */
interface BaseFields { numbers: string, text: string }

const TRANSLATED = 'default_langcode'
const REVISED = 'revision_default revision_translation_affected'

const BASE_FIELDS: Record<string, BaseFields> = {
  // core/modules/user/src/Entity/User.php
  user: {
    numbers: `drupal_internal__uid status created changed access login ${TRANSLATED}`,
    text: 'langcode preferred_langcode preferred_admin_langcode name pass mail timezone init roles',
  },
  // core/modules/node/src/Entity/Node.php
  node: {
    numbers: `drupal_internal__nid drupal_internal__vid revision_timestamp status created changed promote sticky ${TRANSLATED} ${REVISED}`,
    text: 'langcode node_type revision_uid revision_log uid title',
  },
  // core/modules/media/src/Entity/Media.php
  media: {
    numbers: `drupal_internal__mid drupal_internal__vid revision_created status created changed ${TRANSLATED} ${REVISED}`,
    text: 'langcode bundle revision_user revision_log_message uid name thumbnail',
  },
  // core/modules/taxonomy/src/Entity/Term.php
  taxonomy_term: {
    numbers: `drupal_internal__tid drupal_internal__revision_id revision_created status weight changed ${TRANSLATED} ${REVISED}`,
    text: 'langcode vid revision_user revision_log_message name description parent',
  },
  // core/modules/block_content/src/Entity/BlockContent.php
  block_content: {
    numbers: `drupal_internal__id drupal_internal__revision_id revision_created status changed reusable ${TRANSLATED} ${REVISED}`,
    text: 'langcode block_content_type revision_user revision_log info',
  },
  // core/modules/comment/src/Entity/Comment.php
  comment: {
    numbers: `drupal_internal__cid status created changed ${TRANSLATED}`,
    text: 'langcode comment_type uid pid entity_id subject name mail homepage hostname thread entity_type field_name',
  },
  // core/modules/file/src/Entity/File.php
  file: {
    numbers: 'drupal_internal__fid filesize status created changed',
    text: 'langcode uid filename uri filemime',
  },
  // core/modules/menu_link_content/src/Entity/MenuLinkContent.php
  menu_link_content: {
    numbers: `drupal_internal__id drupal_internal__revision_id revision_created enabled external rediscover weight expanded changed ${TRANSLATED} ${REVISED}`,
    text: 'langcode bundle revision_user revision_log_message title description menu_name link parent',
  },
  // core/modules/path_alias/src/Entity/PathAlias.php
  path_alias: {
    numbers: 'drupal_internal__id drupal_internal__revision_id status revision_default',
    text: 'langcode path alias',
  },
}

/** Whether a field's column holds a number or text. A database may refuse to compare one with the other. */
export type FieldKind = 'number' | 'text'

/**
 * The base fields of a resource type, or none where core has no such content entity type.
 *
 * @param type - The resource type, such as `node--article`.
 */
export const baseFieldsOf = (type: string): Map<string, FieldKind> => {
  const [entityType] = type.split('--') as [string]
  const fields = Object.hasOwn(BASE_FIELDS, entityType) ? BASE_FIELDS[entityType]! : { numbers: '', text: '' }
  const named = (names: string, kind: FieldKind) => names.split(' ').filter(Boolean).map((name) => [name, kind] as const)
  return new Map([...named(fields.numbers, 'number'), ...named(fields.text, 'text')])
}
