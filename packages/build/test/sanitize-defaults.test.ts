import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { DEFAULTS } from '../src/sanitize/defaults'
import { defaultsTable } from '../src/sanitize/defaults-table'
import { createPolicy, decideType } from '../src/sanitize/policy'

const policy = createPolicy({}, DEFAULTS)
const PAGE = fileURLToPath(new URL('../../../docs/sanitization.md', import.meta.url))

const named = (type: string) => decideType(policy, type)
/** Decides a type that has a name of the site's own, from its fields. */
const renamed = (...fields: string[]) => decideType(policy, 'acme--thing', { read: 3, visible: 3, unpublished: 0, fields: new Set(fields) })

describe('the built-in table', () => {
  it.each(['consumer--consumer', 'oauth2_scope--oauth2_scope', 'oauth2_token_type--oauth2_token_type', 'oauth2_token--access_token', 'action--action'])('never reads %s', (type) => {
    expect(named(type)).toMatchObject({ action: 'drop', by: 'never' })
  })

  it.each(['user--user', 'user_role--user_role', 'image_style--image_style', 'view--view', 'taxonomy_vocabulary--taxonomy_vocabulary', 'component--component'])('keeps %s', (type) => {
    expect(named(type)).toMatchObject({ action: 'keep', by: 'name' })
  })

  it.each(['file--file', 'comment--comment', 'comment--post_comment'])('keeps what a visitor sees of %s', (type) => {
    expect(named(type)).toMatchObject({ action: 'seen', by: 'name' })
  })

  it.each([
    'easy_email--default', 'easy_email_override--easy_email_override', 'symfony_mailer_lite_transport--symfony_mailer_lite_transport', 'search_api_server--search_api_server', 'eca--eca',
    'contact_message--feedback', 'webform_submission--contact', 'key--key', 'profile--profile', 'profile--customer', 'event_enrollment--event_enrollment', 'message--join_to_group',
    'commerce_order--default', 'commerce_order_item--default', 'commerce_payment--payment_default', 'commerce_payment_method--credit_card', 'commerce_payment_gateway--commerce_payment_gateway',
    // As Commerce API names them.
    'order--default', 'order-item--default', 'payment--payment-default', 'payment-method--credit-card', 'payment-gateway',
  ])('drops %s', (type) => {
    expect(named(type)).toMatchObject({ action: 'drop', by: 'name' })
  })

  it.each(['node--article', 'media--image', 'product--physical', 'message_template--message_template', 'comment_type--comment_type', 'profile_type--profile_type', 'webform--webform', 'store--online', 'group_content--club-group_node-event'])('leaves %s to the fallback', (type) => {
    expect(named(type)).toEqual({ by: 'reading' })
  })

  it('leaves an activity and a group membership to the fallback, with field rules', () => {
    expect(named('activity--activity')).toEqual({ by: 'reading', kind: 'activity' })
    expect(named('group_content--club-group_membership')).toEqual({ by: 'reading', kind: 'membership' })
    expect(named('group_relationship--club-group_membership')).toEqual({ by: 'reading', kind: 'membership' })
  })

  it('names each type once', () => {
    const types = DEFAULTS.flatMap((row) => row.types)
    expect(new Set(types).size).toBe(types.length)
  })
})

describe('a renamed type', () => {
  it.each([
    ['an order', ['order_items', 'order_number', 'email', 'state'], 'commerce_order--*'],
    ['a line of an order', ['purchased_entity', 'unit_price', 'quantity', 'title'], 'commerce_order_item--*'],
    ['a payment', ['payment_gateway', 'remote_id', 'amount'], 'commerce_payment--*'],
    ['a profile', ['profile_type', 'is_default', 'uid'], 'profile--*'],
    ['a form submission', ['webform_id', 'in_draft', 'remote_addr'], 'webform_submission--*'],
    ['a contact message', ['contact_form', 'mail', 'subject'], 'contact_message--*'],
    ['sent mail', ['recipient_address', 'body_html', 'subject'], 'easy_email--*'],
    ['a key', ['key_type', 'key_provider', 'key_input'], 'key--*'],
    ['an enrolment', ['field_event', 'field_account'], 'event_enrollment--*'],
    ['a notice', ['template', 'arguments'], 'message--*'],
  ])('is dropped when it is %s', (_, fields, rule) => {
    expect(renamed(...fields)).toMatchObject({ action: 'drop', by: 'fields', rule })
  })

  it('keeps its field rules when it is an account or a comment', () => {
    expect(renamed('preferred_langcode', 'preferred_admin_langcode', 'name')).toMatchObject({ action: 'keep', kind: 'user' })
    expect(renamed('display_name')).toMatchObject({ action: 'keep', kind: 'user' })
    expect(renamed('thread', 'field_name', 'entity_type', 'subject')).toMatchObject({ action: 'seen', kind: 'comment' })
    expect(renamed('field_activity_output_text')).toEqual({ action: 'permitted', by: 'fallback', kind: 'activity' })
    expect(renamed('plugin_id', 'gid', 'group_roles')).toEqual({ action: 'permitted', by: 'fallback', kind: 'membership' })
  })

  it.each([
    ['a shop', ['name', 'mail', 'address', 'is_default', 'store_type']],
    ['a product variation', ['sku', 'title', 'price', 'product_id']],
    ['an article with a comment field', ['title', 'comment', 'field_name']],
  ])('is not taken for something else when it is %s', (_, fields) => {
    expect(renamed(...fields)).toEqual({ action: 'permitted', by: 'fallback' })
  })
})

it('is the table the docs print', async () => {
  const page = readFileSync(PAGE, 'utf8')
  const current = page.replace(/(<!-- defaults:start -->\n)[\s\S]*(<!-- defaults:end -->)/, (_, start: string, end: string) => `${start}\n${defaultsTable(DEFAULTS)}\n\n${end}`)
  expect(current).toContain('| Everything else ')
  // `vitest -u` writes the page again.
  await expect(current).toMatchFileSnapshot(PAGE)
})
