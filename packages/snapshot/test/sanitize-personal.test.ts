import { describe, expect, it } from 'vitest'
import { losesForm, personalFields } from '../src/sanitize/personal'
import { resource } from './sanitize-site'

const looks = (attributes: Record<string, unknown>, config = false) => personalFields([resource('node--page', 'a', attributes)], () => config, (field) => field.endsWith('.field_email')).map(({ field, look }) => `${field.split('.')[1]} ${look}`)

describe('a field that looks personal', () => {
  it.each(['field_first_name', 'fieldLastName', 'surname', 'field_phone', 'birthdate', 'field_date_of_birth', 'field-home-address', 'postcode', 'contact_person'])('does so by the name %s', (name) => {
    expect(looks({ [name]: 'x' })).toEqual([`${name} name`])
  })

  it.each(['name', 'title', 'field_filename', 'machine_name', 'emailed', 'streetlight', 'field_email'])('does not by the name %s', (name) => { expect(looks({ [name]: 'x' })).toEqual([]) })

  it.each([[''], [null], [[]], [{}], [true]])('does not when it is %j', (value) => { expect(looks({ field_phone: value })).toEqual([]) })

  it.each([
    ['Write to sam@planted.test today', 'address'], ['Call +44 20 7946 0958', 'telephone'], ['Call (020) 7946 0958', 'telephone'], ['02079460958', 'telephone'],
  ])('does so by the value %s', (text, look) => { expect(looks({ body: { value: text, list: [1] } })).toEqual([`body ${look}`]) })

  it.each(['a@example.com', 'logo@2x.png', '2024-01-02', '1024 768', '0 0 24 24', '00000003-0000-4000-8000-000000000000', '/node/0123456789', '#00112233', '5 items'])('does not by the value %s', (text) => {
    expect(looks({ body: text })).toEqual([])
  })

  it('of configuration only does so by an address', () => {
    expect(looks({ phone: '02079460958', note: 'Ask sam@planted.test' }, true)).toEqual(['note address'])
  })

  it('is counted by the resources that have it', () => {
    const pages = ['a', 'b', 'a'].map((id) => resource('node--page', id, { body: 'sam@planted.test and pat@planted.test' }))
    expect(personalFields(pages, () => false, () => false)).toEqual([{ field: 'node--page.body', look: 'address', count: 2 }])
  })
})

describe('a replacement that does not fit its field', () => {
  it.each([
    ['field_site', undefined, 'https://planted.test', 'redacted', true],
    ['field_site', undefined, { uri: 'internal:/node/1', title: 'x' }, { uri: 'redacted', title: 'redacted' }, true],
    ['field_day', undefined, '2024-01-02', 'redacted', true],
    ['field_choice', 'list_string', 'one', 'redacted', true],
    ['metatag', undefined, [{ tag: 'meta', attributes: {} }], [{ tag: 'redacted', attributes: {} }], true],
    ['field_level', 'list_integer', 3, 0, true],
    ['field_age', undefined, 44, 'redacted', true],
    ['field_note', 'string', 'one', 'redacted', false],
    ['field_site', undefined, 'https://planted.test', null, false],
    ['mail', 'email', 'sam@planted.test', 'user-1@example.com', false],
  ])('%s of the storage type %s: %j', (field, storage, original, replacement, expected) => { expect(losesForm({ field, replacer: 'redact', original, replacement }, storage)).toBe(expected) })

  it('is not a name that was an address, or a secret of configuration', () => {
    expect(losesForm({ field: 'name', replacer: 'name', original: 'sam@planted.test', replacement: 'user-1' }, undefined)).toBe(false)
    expect(losesForm({ field: 'settings', by: 'configuration', replacer: 'redact', original: { secret: { url: 'https://planted.test' } }, replacement: { secret: { url: '<redacted>' } } }, undefined)).toBe(false)
  })
})
