import { createHash } from 'node:crypto'
import type { Resource } from 'decoupled-drupal-mock'
import { describe, expect, it } from 'vitest'
import { DEFAULTS } from '../src/sanitize/defaults'
import { storageTypes } from '../src/sanitize/field-rules'
import { stableKeys } from '../src/sanitize/keys'
import { createPolicy, decideType, fieldsOf } from '../src/sanitize/policy'
import type { SanitizeRules } from '../src/sanitize/policy'
import { replaceValues } from '../src/sanitize/replace'

// Every person, address and number here is made up.
const EPOCH = '1970-01-01T00:00:00+00:00'

/** A resource with the attributes given, and the ids a site gives one. */
const resource = (type: string, attributes: Record<string, unknown>, relationships?: Resource['relationships'], id = `uuid-of-${type}`): Resource => ({ type, id, links: { self: { href: `https://drupal.invalid/${id}` } }, attributes, ...(relationships ? { relationships } : {}) })

const account = (uid: number, more: Record<string, unknown> = {}, relationships?: Resource['relationships'], type = 'user--user'): Resource =>
  resource(type, { drupal_internal__uid: uid, display_name: 'Marlow Quibble', name: 'marlow-q', mail: 'marlow@quibble.example', init: null, preferred_langcode: 'fr', preferred_admin_langcode: null, ...more }, relationships, `account-${uid}`)

const storage = (entity_type: string, field_name: string, field_storage_config_type: string): Resource => resource('field_storage_config--field_storage_config', { entity_type, field_name, field_storage_config_type }, undefined, `${entity_type}.${field_name}`)

/** Replaces the values of every resource, as a snapshot of just these would. */
const sanitize = (resources: Resource[], rules: SanitizeRules = {}) => {
  const policy = createPolicy(rules, DEFAULTS)
  const kindOf = (type: string) => {
    const ofType = resources.filter((item) => item.type === type)
    return decideType(policy, type, { read: ofType.length, visible: ofType.length, unpublished: 0, fields: fieldsOf(ofType) }).kind
  }
  const replacements = { policy, kindOf, keyOf: stableKeys(resources, (type) => kindOf(type) === 'user'), storageOf: storageTypes(resources) }
  return resources.map((item) => replaceValues(item, replacements))
}

/** The attributes of the first resource, once replaced. */
const attributesOf = (resources: Resource[], rules?: SanitizeRules): Record<string, unknown> => sanitize(resources, rules)[0]!.resource.attributes!

/** One field of a node, once replaced. */
const field = (name: string, value: unknown, rules?: SanitizeRules, ...others: Resource[]): unknown => attributesOf([resource('node--office', { drupal_internal__nid: 5, [name]: value }), ...others], rules)[name]

describe('an account', () => {
  it('loses what says who it is, and keeps what the mock reads', () => {
    const kept = { drupal_internal__uid: 12, langcode: 'en', preferred_langcode: 'fr', preferred_admin_langcode: null, status: true, created: '2026-01-02T03:04:05+00:00', changed: '2026-01-02T03:04:05+00:00', default_langcode: true }
    expect(attributesOf([account(12, { ...kept, init: 'first@quibble.example', timezone: 'Europe/Paris', access: '2026-05-06T07:08:09+00:00', login: '2026-05-06T07:08:09+00:00' })])).toEqual({
      ...kept, name: 'user-12', display_name: 'user-12', mail: 'user-12@example.com', init: 'user-12@example.com', timezone: 'UTC', access: EPOCH, login: EPOCH,
    })
  })

  it('loses the fields a module or a site added', () => {
    const added = {
      field_biography: { value: 'I keep bees.', format: 'basic_html', processed: '<p>I keep bees.</p>' },
      field_phone: '01632 960123',
      field_age: 44,
      field_newsletter: true,
      metatag: [{ tag: 'meta', attributes: { name: 'title', content: 'Marlow Quibble | A site' } }],
      path: { alias: '/people/marlow-quibble', pid: 3, langcode: 'en' },
    }
    expect(attributesOf([account(12, added)])).toMatchObject({
      field_biography: { value: 'Redacted.', format: 'basic_html', processed: '<p>Redacted.</p>' },
      field_phone: '202-555-0100',
      field_age: 0,
      field_newsletter: true,
      metatag: [{ tag: 'meta', attributes: { name: 'title', content: 'redacted' } }],
      path: { alias: null, pid: 3, langcode: 'en' },
    })
    expect(attributesOf([account(12, { path: '/people/marlow-quibble' })]).path).toBe('/user-12')
  })

  it('gets the same name in a copy a visitor read, which has no id', () => {
    const label = resource('user--user', { display_name: 'Marlow Quibble' }, undefined, 'account-12')
    expect(sanitize([label, account(12)]).map(({ resource: { attributes } }) => attributes!.display_name)).toEqual(['user-12', 'user-12'])
  })

  it('takes its id from a relationship when no copy has it', () => {
    const label = resource('user--user', { display_name: 'Marlow Quibble' }, undefined, 'account-12')
    const article = resource('node--article', {}, { uid: { data: { type: 'user--user', id: 'account-12', meta: { drupal_internal__target_id: 12 } } }, field_terms: { data: [{ type: 'taxonomy_term--tags', id: 'x' }] } })
    expect(attributesOf([label, article])).toEqual({ display_name: 'user-12' })
    expect(attributesOf([label])).toEqual({ display_name: 'user-account-12' })
  })

  it('loses its picture and its other files, and keeps its roles', () => {
    const roles = { data: [{ type: 'user_role--user_role', id: 'r' }] }
    const file = { type: 'file--file', id: 'f' }
    const { resource: after, changes } = sanitize([account(12, {}, { roles, user_picture: { data: file, links: { self: { href: 'x' } } }, field_photos: { data: [file] }, field_team: { data: null } })])[0]!
    expect(after.relationships).toEqual({ roles, user_picture: { data: null, links: { self: { href: 'x' } } }, field_photos: { data: [] }, field_team: { data: null } })
    expect(changes.filter(({ rule }) => rule === 'user.files').map(({ field: name, original }) => [name, original])).toEqual([['user_picture', file], ['field_photos', [file]]])
  })

  it('is known by its fields when its type is renamed', () => {
    expect(attributesOf([account(12, { field_club: 'Bees' }, undefined, 'member')])).toMatchObject({ name: 'user-12', mail: 'user-12@example.com', field_club: 'redacted' })
  })

  it('keeps everything when it is not to be anonymised, bar what a rule names', () => {
    const before = account(12, { field_phone: '01632 960123' }, { user_picture: { data: { type: 'file--file', id: 'f' } } })
    expect(sanitize([before], { users: { anonymise: false } })[0]).toEqual({ resource: before, changes: [], choices: [] })
    expect(attributesOf([before], { users: { anonymise: false }, fields: { 'user--user.mail': 'fake' } })).toMatchObject({ name: 'marlow-q', mail: 'user-12@example.com' })
  })

  it('has the values no other account has', () => {
    const all = sanitize([account(1), account(12), account(112)]).map(({ resource: { attributes } }) => attributes!)
    for (const name of ['name', 'mail']) expect(new Set(all.map((attributes) => attributes[name])).size).toBe(3)
  })
})

describe('other kinds of resource', () => {
  it('replaces who wrote a comment, by its own id', () => {
    const comment = { drupal_internal__cid: 7, subject: 'Bees', name: 'Odette', mail: 'odette@quibble.example', homepage: 'https://odette.example', hostname: '198.51.100.7', thread: '01/', entity_type: 'node', field_name: 'comment' }
    const expected = { ...comment, name: 'visitor-7', mail: 'comment--comment.7.mail@example.com', homepage: null, hostname: '192.0.2.1' }
    expect(attributesOf([resource('comment--comment', comment)])).toEqual(expected)
    expect(attributesOf([resource('remark', comment)])).toEqual({ ...expected, mail: 'remark.7.mail@example.com' })
  })

  it('replaces the name a group membership has as its label', () => {
    expect(attributesOf([resource('group_content--club-group_membership', { drupal_internal__id: 3, label: 'marlow-q' })]).label).toBe('member-3')
    expect(attributesOf([resource('group_content--club-group_node-event', { drupal_internal__id: 3, label: 'Open day' })]).label).toBe('Open day')
  })

  it('replaces the text of an activity', () => {
    const text = { value: '<p>Odette liked a post</p>', format: 'html', processed: '<p>Odette liked a post</p>' }
    expect(attributesOf([resource('activity--activity', { field_activity_output_text: text })]).field_activity_output_text).toEqual({ value: 'Redacted.', format: 'html', processed: '<p>Redacted.</p>' })
  })
})

describe('the rules by name', () => {
  it.each(['mail', 'init', 'field_contact_email', 'field_work_mail', 'email', 'fieldContactEmail'])('replace %s with an address', (name) => {
    expect(field(name, 'odette@quibble.example')).toMatch(/^[a-z0-9._-]{1,64}@example\.com$/)
  })

  it.each(['email_note', 'mailing_list', 'title'])('leave %s', (name) => {
    expect(field(name, 'Some text')).toBe('Some text')
  })

  it('replace the notes of staff with null', () => {
    expect(field('revision_log', 'Odette asked for this')).toBeNull()
    expect(field('revision_log_message', 'Odette asked for this')).toBeNull()
  })

  it('replace an IP address and a session', () => {
    expect([field('ip_address', '198.51.100.7'), field('remote_addr', '198.51.100.7'), field('session_id', 'abc')]).toEqual(['192.0.2.1', '192.0.2.1', 'redacted'])
  })

  it('keep the shape of the value', () => {
    expect(field('field_email', null)).toBeNull()
    expect(field('field_email', '')).toBe('')
    expect(field('field_show_email', false)).toBe(false)
    expect(field('field_email', ['a@quibble.example', '', 'b@quibble.example'])).toEqual(['node--office.5.field_email@example.com', '', 'node--office.5.field_email.2@example.com'])
    expect(field('field_email', [{ value: 'a@quibble.example', label: 'Odette' }])).toEqual([{ value: 'node--office.5.field_email@example.com', label: 'redacted' }])
  })
})

describe('the rules by storage type', () => {
  it('replace a telephone number whatever its field is called', () => {
    const line = storage('node', 'field_direct_line', 'telephone')
    expect(field('field_direct_line', '01632 960123', {}, line)).toBe('202-555-0100')
    expect(field('fieldDirectLine', '01632 960123', {}, line)).toBe('202-555-0100')
    expect(field('field_direct_line', { value: '01632 960123', e164: '+441632960123', note: 'Odette' }, {}, line)).toEqual({ value: '202-555-0100', e164: '+12025550100', note: 'redacted' })
    expect(field('field_direct_line', { value: '01632 960123', e164: null }, {}, line)).toEqual({ value: '202-555-0100', e164: null })
    expect(field('field_direct_line', '01632 960123')).toBe('01632 960123')
  })

  it('replace an email field with an unhelpful name', () => {
    expect(field('field_reach', 'odette@quibble.example', {}, storage('node', 'field_reach', 'email'))).toBe('node--office.5.field_reach@example.com')
  })

  it('replace an address, and keep its country and region', () => {
    const address = {
      langcode: null, country_code: 'GB', administrative_area: 'Kent', locality: 'Nowhere', dependent_locality: '', postal_code: 'ZZ1 1ZZ', sorting_code: '9',
      address_line1: '4 Hive Lane', address_line2: 'Flat 2', address_line3: null, organization: 'Quibble Ltd', given_name: 'Odette', additional_name: 'B', family_name: 'Quibble', extra: 'x',
    }
    expect(field('field_place', address, {}, storage('node', 'field_place', 'address'))).toEqual({
      langcode: null, country_code: 'GB', administrative_area: 'Kent', locality: 'Example Town', dependent_locality: '', postal_code: '00000', sorting_code: '00000',
      address_line1: '1 Example Street', address_line2: 'Example Building', address_line3: null, organization: 'node-5', given_name: 'Sample', additional_name: 'Sample', family_name: 'node-5', extra: 'redacted',
    })
    expect(field('field_place', '4 Hive Lane', {}, storage('node', 'field_place', 'address'))).toBe('redacted')
  })

  it('go by the entity type, and by the field alone when a type is renamed', () => {
    const stores = [storage('node', 'field_line', 'string'), storage('media', 'field_line', 'telephone'), storage('media', 'field_note', 'string')]
    expect(field('field_line', 'A1', {}, ...stores)).toBe('A1')
    const renamed = resource('branch', { field_line: '01632 960123', field_note: 'Shut', title: 'North' })
    expect(attributesOf([renamed, ...stores])).toEqual({ field_line: '202-555-0100', field_note: 'Shut', title: 'North' })
  })

  it('are not there when no field storage was read', () => {
    expect(storageTypes([resource('node--office', { field_name: 'x' }), { type: 'node--bare', id: '1' }])).toBeUndefined()
  })
})

describe('the rules of a config', () => {
  it('come before the built-in ones', () => {
    expect(field('field_email', 'office@quibble.example', { fields: { 'node--office.field_email': 'keep' } })).toBe('office@quibble.example')
    expect(field('field_email', 'office@quibble.example', { fields: { 'node--*.field_email': 'null' } })).toBeNull()
    expect(field('field_notes', 'Odette is away', { fields: { '*.field_notes': 'redact' } })).toBe('redacted')
  })

  it.each([
    ['field_phone', '01632 960123', '202-555-0100'],
    ['homePhoneNumber', '01632 960123', '202-555-0100'],
    ['field_email', 'odette@quibble.example', 'node--office.5.field_email@example.com'],
    ['title', ['Odette', 'Marlow'], ['node-5', 'node-5-2']],
    ['field_born', '1980-02-03', '1970-01-01'],
    ['field_seen', '1980-02-03T04:05:06', '1970-01-01T00:00:00'],
    ['field_met', '1980-02-03T04:05:06+01:00', EPOCH],
    ['field_site', { uri: 'https://odette.example/', title: 'Odette', options: [] }, { uri: 'https://example.com/node-5', title: 'node-5-2', options: [] }],
    ['revision_log', 'Odette asked for this', 'node-5'],
    ['field_count', 7, 0],
  ])('make up a value for %s that fits it', (name, value, expected) => {
    expect(field(name, value, { fields: { [`node--office.${name}`]: 'fake' } })).toEqual(expected)
  })

  it('reach one property of a field', () => {
    const place = storage('node', 'field_place', 'address')
    const address = { country_code: 'GB', locality: 'Nowhere', given_name: 'Odette', family_name: 'Quibble' }
    expect(field('field_place', address, { fields: { 'node--office.field_place.locality': 'keep' } }, place)).toEqual({ country_code: 'GB', locality: 'Nowhere', given_name: 'Sample', family_name: 'node-5' })
    expect(field('field_place', [address, null], { fields: { 'node--office.field_place.family_name': 'fake', 'node--office.field_place.given_name': 'null' } })).toEqual([{ ...address, given_name: null, family_name: 'node-5' }, null])
    expect(field('field_people', { email: 'odette@quibble.example', title: 'Odette', role: 'Chair' }, { fields: { 'node--office.field_people.email': 'fake', 'node--office.field_people.title': 'redact' } })).toEqual({ email: 'node--office.5.field_people.email@example.com', title: 'redacted', role: 'Chair' })
    expect(field('field_place', address, { fields: { 'node--office.field_place': 'null', 'node--office.field_place.locality': 'keep' } })).toBeNull()
  })

  it('empty a relationship, or keep the one of an account', () => {
    const link = { data: { type: 'node--person', id: 'p' } }
    const file = { data: { type: 'file--file', id: 'f' } }
    const [office, user] = sanitize([resource('node--office', {}, { field_head: link, field_deputy: link }), account(12, {}, { user_picture: file })], { fields: { 'node--office.field_head': 'redact', 'user--user.user_picture': 'keep' } })
    expect(office!.resource.relationships).toEqual({ field_head: { data: null }, field_deputy: link })
    expect(user!.resource.relationships).toEqual({ user_picture: file })
  })
})

describe('what was replaced', () => {
  it('is told with the rule for each value', () => {
    const [{ changes }] = sanitize([resource('node--office', { drupal_internal__nid: 5, field_email: 'a@quibble.example', field_line: '1', revision_log: null, field_spot: { x: 'a', y: 'b' } }), storage('node', 'field_line', 'telephone')], { fields: { 'node--office.field_spot.x': 'redact' } }) as [ReturnType<typeof replaceValues>]
    expect(changes).toEqual([
      { field: 'field_email', by: 'name', rule: 'email', replacer: 'email', original: 'a@quibble.example', replacement: 'node--office.5.field_email@example.com' },
      { field: 'field_line', by: 'storage', rule: 'telephone', replacer: 'telephone', original: '1', replacement: '555-0100' },
      { field: 'field_spot', property: 'x', by: 'config', rule: 'node--office.field_spot.x', replacer: 'redact', original: { x: 'a', y: 'b' }, replacement: { x: 'redacted', y: 'b' } },
    ])
  })

  it('leaves the resource that was read as it was, and one with nothing to replace alone', () => {
    const before = [account(12, {}, { user_picture: { data: { type: 'file--file', id: 'f' } } }), { type: 'node--bare', id: '1' }]
    const copy = structuredClone(before)
    const after = sanitize(before)
    expect(before).toEqual(copy)
    expect(after[1]).toEqual({ resource: before[1], changes: [], choices: [] })
  })

  it('leaves ids, links and every reference, with those to what is missing or virtual', () => {
    const relationships: Resource['relationships'] = {
      uid: { data: { type: 'user--user', id: 'account-12', meta: { drupal_internal__target_id: 12 } } },
      field_office: { data: [{ type: 'unknown', id: 'missing', meta: { links: { help: { href: 'https://drupal.invalid/help' } } } }] },
      parent: { data: [{ type: 'taxonomy_term--tags', id: 'virtual', meta: { links: { help: { href: 'https://drupal.invalid/help' } } } }] },
    }
    const article = resource('node--article', { drupal_internal__nid: 9, field_email: 'a@quibble.example' }, relationships)
    const [after, user] = sanitize([article, account(12)])
    expect(after!.resource).toEqual({ ...article, attributes: { drupal_internal__nid: 9, field_email: 'node--article.9.field_email@example.com' } })
    expect(user!.resource).toMatchObject({ type: 'user--user', id: 'account-12', links: { self: { href: 'https://drupal.invalid/account-12' } } })
  })
})

describe('a replacement', () => {
  const inputs = () => [account(12), account(13), resource('node--office', { drupal_internal__nid: 5, field_email: 'odette@quibble.example' })]

  it('is the same on every run, in any order', () => {
    const first = sanitize(inputs()).map((after) => after.resource)
    expect(sanitize(inputs()).map((after) => after.resource)).toEqual(first)
    expect(sanitize(inputs().reverse()).map((after) => after.resource).reverse()).toEqual(first)
  })

  it('does not depend on the original', () => {
    expect(field('field_email', 'odette@quibble.example')).toBe(field('field_email', 'someone.else@quibble.example'))
  })

  it('is no hash of the original', () => {
    const text = JSON.stringify(sanitize(inputs()).map((after) => after.resource))
    for (const original of ['Marlow Quibble', 'marlow-q', 'marlow@quibble.example', 'odette@quibble.example']) {
      expect(text).not.toContain(original)
      for (const algorithm of ['sha256', 'sha1', 'md5']) expect(text).not.toContain(createHash(algorithm).update(original).digest('hex').slice(0, 12))
    }
  })

  it('is an address of its own for each place, however long or odd the place is', () => {
    const uuids = ['3f1c9c1e-0000-4000-8000-000000000001', '3f1c9c1e-0000-4000-8000-000000000002']
    const places = [
      ...uuids.map((id) => resource('node--regional_office', { field_contact_email: 'x@quibble.example', field_other_contact_email: 'x@quibble.example' }, undefined, id)),
      ...['a.b', 'a b', 'a_b', 'A_b', 'a..b'].map((name) => resource('thing--thing', { drupal_internal__id: name, mail: 'x@quibble.example' }, undefined, name)),
    ]
    const found = sanitize(places).flatMap(({ changes }) => changes.map(({ replacement }) => replacement as string))
    expect(found).toHaveLength(9)
    expect(new Set(found).size).toBe(9)
    for (const address of found) expect(address).toMatch(/^[a-z0-9_-]+(\.[a-z0-9_-]+)*@example\.com$/)
    expect(Math.max(...found.map((address) => address.indexOf('@')))).toBeLessThanOrEqual(64)
  })
})
