import type { Resource } from 'decoupled-drupal-mock'
import { describe, expect, it } from 'vitest'
import { matches, plainName } from '../src/sanitize/names'
import { configFieldRule, createPolicy, decideType, fieldsOf } from '../src/sanitize/policy'
import type { DefaultRule, SanitizeRules, TypeReading } from '../src/sanitize/policy'

const TABLE: DefaultRule[] = [
  { types: ['consumer--consumer'], action: 'never', basis: 'A test' },
  { types: ['user--user'], action: 'keep', kind: 'user', shapes: [{ all: ['preferred_langcode', 'preferred_admin_langcode'] }, { only: ['display_name'] }], basis: 'A test' },
  { types: ['commerce_order--*', 'order--*'], action: 'drop', shapes: [{ all: ['order_items', 'order_number'] }], basis: 'A test' },
  { types: ['activity--*'], kind: 'activity', basis: 'A test' },
]

const policy = (rules: SanitizeRules = {}) => createPolicy(rules, TABLE)
const reading = (read: number, visible: number, ...fields: string[]): TypeReading => ({ read, visible, unpublished: 0, fields: new Set(fields) })

describe('matches', () => {
  it.each([
    ['node--article', 'node--article', true],
    ['node--article', 'node--article_two', false],
    ['*', 'node--article', true],
    ['*', '', true],
    ['node--*', 'node--article', true],
    ['node--*', 'node--', true],
    ['node--*', 'commerce_node--article', false],
    ['*_email', 'field_email', true],
    ['*_email', 'field_email_note', false],
    ['group_*--*-membership', 'group_content--club-membership', true],
    ['group_*--*-membership', 'group_content-membership', false],
    ['a*b*c*d', 'a-b-c-d', true],
    ['a*b*c*d', 'a-c-b-d', false],
    // The two ends may not share a character.
    ['ab*ba', 'aba', false],
    ['a*bc*cd', 'abcd', false],
    // Nothing in a pattern but `*` is special.
    ['node..a*', 'node--article', false],
  ])('%s and %s', (pattern, name, expected) => {
    expect(matches(pattern, name)).toBe(expected)
  })
})

describe('plainName', () => {
  it.each([
    ['field_work_email', 'field_work_email'],
    ['fieldWorkEmail', 'field_work_email'],
    ['order-number', 'order_number'],
    ['drupal_internal__uid', 'uid'],
  ])('%s', (name, expected) => {
    expect(plainName(name)).toBe(expected)
  })
})

describe('the action of a type', () => {
  it('is the exact rule of the config before any pattern', () => {
    const rules = policy({ types: { 'node--*': 'seen', 'node--press_release': 'drop' } })
    expect(decideType(rules, 'node--press_release')).toEqual({ action: 'drop', by: 'config', rule: 'node--press_release' })
    expect(decideType(rules, 'node--article')).toEqual({ action: 'seen', by: 'config', rule: 'node--*' })
  })

  it('is the longest pattern that matches, in whatever order the config has them', () => {
    const rules = { '*': 'drop', 'node--press_*': 'keep', 'node--*': 'seen' } as const
    const reversed = Object.fromEntries(Object.entries(rules).reverse())
    for (const types of [rules, reversed]) {
      expect(decideType(policy({ types }), 'node--press_release').action).toBe('keep')
      expect(decideType(policy({ types }), 'media--image').action).toBe('drop')
    }
  })

  it('is what keeps the least when two patterns are as long', () => {
    for (const types of [{ 'node--*': 'keep', '*--note': 'seen' }, { '*--note': 'seen', 'node--*': 'keep' }] as const) expect(decideType(policy({ types }), 'node--note').action).toBe('seen')
  })

  it('is the rule of the config before the built-in table', () => {
    expect(decideType(policy({ types: { 'user--user': 'drop' } }), 'user--user')).toEqual({ action: 'drop', by: 'config', rule: 'user--user', kind: 'user' })
  })

  it('is the built-in table when the config has no rule', () => {
    expect(decideType(policy(), 'commerce_order--default')).toEqual({ action: 'drop', by: 'name', rule: 'commerce_order--*' })
    // Even when a visitor can read some of it.
    expect(decideType(policy(), 'order--default', reading(4, 4)).action).toBe('drop')
  })

  it('cannot turn on a type that is never read', () => {
    for (const types of [{ 'consumer--consumer': 'keep' }, { '*': 'keep' }] as const) expect(decideType(policy({ types }), 'consumer--consumer')).toEqual({ action: 'drop', by: 'never', rule: 'consumer--consumer' })
  })

  it('falls back to dropping a type a visitor reads nothing of', () => {
    expect(decideType(policy(), 'acme_ledger--entry', reading(40, 0))).toEqual({ action: 'drop', by: 'fallback' })
  })

  it.each([[3, 'permitted'], [2, 'drop']])('takes a type that no visitor reads and that has %i of 3 unpublished for one to %s', (unpublished, action) => {
    expect(decideType(policy(), 'node--page', { ...reading(3, 0), unpublished })).toEqual({ action, by: 'fallback' })
  })

  it.each([[40, 40], [40, 1], [0, 0]])('falls back to permitted when %i were read and a visitor reads %i', (read, visible) => {
    expect(decideType(policy(), 'node--article', reading(read, visible))).toEqual({ action: 'permitted', by: 'fallback' })
  })

  it('is not known from the name alone when it takes the fallback', () => {
    expect(decideType(policy(), 'node--article')).toEqual({ by: 'reading' })
    expect(decideType(policy(), 'activity--activity')).toEqual({ by: 'reading', kind: 'activity' })
  })

  it('leaves a row without an action to the fallback, with its field rules', () => {
    expect(decideType(policy(), 'activity--activity', reading(9, 3))).toEqual({ action: 'permitted', by: 'fallback', kind: 'activity' })
  })
})

describe('a type the site has renamed', () => {
  it('is known by its fields', () => {
    const fields = fieldsOf([{ type: 'purchase', id: '1', attributes: { orderNumber: '7' }, relationships: { 'order-items': { data: [] } } }])
    expect(decideType(policy(), 'purchase', { read: 1, visible: 1, unpublished: 0, fields })).toEqual({ action: 'drop', by: 'fields', rule: 'commerce_order--*' })
  })

  it('is known when each resource has only some of the fields', () => {
    const resources: Resource[] = [{ type: 'purchase', id: '1', attributes: { order_number: '7' } }, { type: 'purchase', id: '2', relationships: { order_items: { data: [] } } }, { type: 'purchase', id: '3' }]
    expect(decideType(policy(), 'purchase', { read: 3, visible: 3, unpublished: 0, fields: fieldsOf(resources) }).by).toBe('fields')
  })

  it('is an account when a display name is all a visitor gets of it', () => {
    expect(decideType(policy(), 'member', reading(2, 2, 'display_name'))).toEqual({ action: 'keep', by: 'fields', rule: 'user--user', kind: 'user' })
    expect(decideType(policy(), 'node--sign', reading(2, 2, 'display_name', 'title')).by).toBe('fallback')
  })

  it('keeps its field rules when the config decides the action', () => {
    expect(decideType(policy({ types: { member: 'seen' } }), 'member', reading(2, 2, 'preferred_langcode', 'preferred_admin_langcode', 'name'))).toEqual({ action: 'seen', by: 'config', rule: 'member', kind: 'user' })
  })
})

describe('the rule of a config for a field', () => {
  const rules = policy({ fields: { 'node--*.field_note': 'redact', 'node--office.field_note': 'keep', '*.field_*': 'null', 'node--office.field_address.given_name': 'fake', 'node--office.field_address.*': 'keep' } })

  it('is the exact one, then the longest pattern', () => {
    expect(configFieldRule(rules, 'node--office', 'field_note')).toMatchObject({ rule: 'node--office.field_note', action: 'keep' })
    expect(configFieldRule(rules, 'node--article', 'field_note')).toMatchObject({ rule: 'node--*.field_note', action: 'redact' })
    expect(configFieldRule(rules, 'media--image', 'field_note')).toMatchObject({ rule: '*.field_*', action: 'null' })
    expect(configFieldRule(rules, 'node--office', 'title')).toBeUndefined()
  })

  it('does not take a property for the whole field', () => {
    expect(configFieldRule(rules, 'node--office', 'field_address')).toMatchObject({ action: 'null' })
    expect(configFieldRule(rules, 'node--office', 'field_address', 'given_name')).toMatchObject({ action: 'fake' })
    expect(configFieldRule(rules, 'node--office', 'field_address', 'locality')).toMatchObject({ action: 'keep' })
    expect(configFieldRule(rules, 'node--office', 'field_note', 'value')).toBeUndefined()
  })

  it('is what keeps the least when two patterns are as long', () => {
    expect(configFieldRule(policy({ fields: { 'node--*.a': 'keep', '*--note.a': 'redact', 'n*--note.a': 'fake', '*de--note.a': 'null' } }), 'node--note', 'a')?.action).toBe('null')
  })
})

describe('a config with a mistake', () => {
  it('names every problem, and no rule is used', () => {
    const rules = { types: { 'node--*': 'hide' }, fields: { 'node--office.field_email': 'mask', field_email: 'keep', 'a.b.c.d': 'keep', 'a.b.': 'keep', '.b': 'keep' } } as unknown as SanitizeRules
    expect(() => createPolicy(rules, TABLE)).toThrow([
      '`sanitize.types.node--*` must be "drop" or "seen" or "permitted" or "keep".',
      '`sanitize.fields.node--office.field_email` must be "null" or "redact" or "fake" or "keep".',
      ...['field_email', 'a.b.c.d', 'a.b.', '.b'].map((rule) => `\`sanitize.fields.${rule}\` must name a type and a field, as \`<type>.<field>\` or \`<type>.<field>.<property>\`.`),
    ].join('\n'))
  })

  it('anonymises accounts unless told not to', () => {
    expect(policy().users.anonymise).toBe(true)
    expect(policy({ users: {} }).users.anonymise).toBe(true)
    expect(policy({ users: { anonymise: false } }).users.anonymise).toBe(false)
  })
})
