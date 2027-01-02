// The built-in table: what a snapshot keeps of each type when the config does not say. The table in docs/sanitization.md
// is made from this one. It holds data and must not decide anything itself.
import type { DefaultRule } from './policy.ts'

/** The names of configuration types, which Drupal writes twice. */
const config = (...names: string[]): string[] => names.map((name) => `${name}--${name}`)

/** The built-in table. The first row that has a type's name is used. */
export const DEFAULTS: readonly DefaultRule[] = [
  {
    types: [...config('consumer', 'oauth2_scope', 'oauth2_token_type'), 'oauth2_token--*', ...config('action')],
    action: 'never',
    basis: 'What the recorder skips today',
  },
  {
    types: ['user--user'],
    action: 'keep',
    kind: 'user',
    // Someone who may not read an account gets its display name alone.
    shapes: [{ all: ['preferred_langcode', 'preferred_admin_langcode'] }, { only: ['display_name'] }],
    basis: 'Every preset',
  },
  { types: config('user_role'), action: 'keep', basis: 'Every preset. The mock reads roles to sign an account in' },
  {
    types: config(
      'base_field_override', 'block', 'block_content_type', 'configurable_language', 'date_format', 'editor', 'entity_form_display', 'entity_form_mode',
      'entity_view_display', 'entity_view_mode', 'field_config', 'field_storage_config', 'filter_format', 'image_style', 'language_content_settings', 'media_type',
      'menu', 'node_type', 'responsive_image_style', 'taxonomy_vocabulary', 'view', 'workflow',
    ),
    action: 'keep',
    basis: 'The Umami preset',
  },
  {
    types: config('component', 'content_template', 'pattern', 'page_variant', 'js_component', 'asset_library', 'brand_kit', 'folder'),
    action: 'keep',
    basis: 'The Haven preset',
  },
  { types: ['file--file'], action: 'seen', basis: 'Every preset' },
  {
    types: ['comment--*'],
    action: 'seen',
    kind: 'comment',
    shapes: [{ all: ['thread', 'field_name', 'entity_type'] }],
    basis: 'The Open Social preset',
  },
  {
    types: ['easy_email--*', 'easy_email_override--*', 'symfony_mailer_lite_transport--*'],
    action: 'drop',
    shapes: [{ all: ['recipient_address', 'body_html'] }],
    basis: 'The Haven preset. Sent mail, and how mail is sent',
  },
  { types: ['search_api_server--*', 'eca--*'], action: 'drop', basis: 'The Haven preset. Servers and automation' },
  {
    types: ['contact_message--*'],
    action: 'drop',
    shapes: [{ all: ['contact_form', 'mail'] }],
    basis: "Drupal core's source",
    unverified: true,
  },
  {
    types: ['webform_submission--*'],
    action: 'drop',
    shapes: [{ all: ['webform_id', 'in_draft'] }],
    basis: "Webform's source",
    unverified: true,
  },
  {
    // Commerce API drops the prefix and writes `-` for `_`.
    types: ['commerce_order--*', 'order--*'],
    action: 'drop',
    shapes: [{ all: ['order_items', 'order_number'] }],
    basis: 'The source of Commerce and Commerce API',
    unverified: true,
  },
  {
    types: ['commerce_order_item--*', 'order-item--*'],
    action: 'drop',
    shapes: [{ all: ['purchased_entity', 'unit_price', 'quantity'] }],
    basis: 'The source of Commerce and Commerce API',
    unverified: true,
  },
  {
    types: ['commerce_payment--*', 'commerce_payment_method--*', 'commerce_payment_gateway--*', 'payment', 'payment--*', 'payment-method--*', 'payment-gateway'],
    action: 'drop',
    shapes: [{ all: ['payment_gateway', 'remote_id'] }],
    basis: 'The source of Commerce and Commerce API',
    unverified: true,
  },
  {
    types: ['profile--*'],
    action: 'drop',
    shapes: [{ all: ['profile_type', 'is_default'] }],
    basis: 'The Open Social preset. A Commerce customer is a profile too',
  },
  {
    types: ['key--*'],
    action: 'drop',
    shapes: [{ all: ['key_type', 'key_provider'] }],
    basis: "Key's source",
    unverified: true,
  },
  {
    types: ['event_enrollment--*'],
    action: 'drop',
    shapes: [{ all: ['field_event', 'field_account'] }],
    basis: 'The Open Social preset. Who goes to an event',
  },
  {
    types: ['message--*'],
    action: 'drop',
    shapes: [{ all: ['template', 'arguments'] }],
    basis: 'The Open Social preset. Notices that name people',
  },
  {
    types: ['activity--*'],
    kind: 'activity',
    shapes: [{ all: ['field_activity_output_text'] }],
    basis: 'The Open Social preset. Its text names people',
  },
  {
    types: ['group_content--*-group_membership', 'group_relationship--*-group_membership'],
    kind: 'membership',
    // Of all that a group holds, only a member has roles.
    shapes: [{ all: ['plugin_id', 'gid', 'group_roles'] }],
    basis: 'The Open Social preset. Its label is the name of an account',
  },
]

/** The types that are not even read: they hold secrets, or vary with each install. No rule of a config turns one on. */
export const NEVER_READ: readonly string[] = DEFAULTS.filter(({ action }) => action === 'never').flatMap(({ types }) => types)
