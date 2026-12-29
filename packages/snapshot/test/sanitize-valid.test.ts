/** Every value that a built-in rule makes up is valid for its field. What valid is, is written here a second time. */

import { isIP } from 'node:net'
import type { Resource } from 'decoupled-drupal-mock'
import { describe, expect, it } from 'vitest'
import { DEFAULTS } from '../src/sanitize/defaults'
import { storageTypes } from '../src/sanitize/field-rules'
import { createOriginals, vocabularyOf } from '../src/sanitize/originals'
import { losesForm } from '../src/sanitize/personal'
import { createPolicy } from '../src/sanitize/policy'
import type { Kind, SanitizeRules } from '../src/sanitize/policy'
import { replaceValues } from '../src/sanitize/replace'
import { REPLACERS } from '../src/sanitize/values'
import type { Replacer } from '../src/sanitize/values'
import { resource } from './sanitize-site'

/** Replaces one field of an account, or of another kind of resource, by the rules. */
const replace = (field: string, value: unknown, { storage, kind = 'user', rules = {}, key = '12' }: { storage?: string | undefined, kind?: Kind | undefined, rules?: SanitizeRules, key?: string } = {}) => {
  const given = resource(`${kind}--${kind}`, key, { [field]: value })
  const after = replaceValues(given, { policy: createPolicy(rules, DEFAULTS), kindOf: () => kind, keyOf: ({ id }) => id, storageOf: () => storage })
  return { ...after, given, value: after.resource.attributes![field] }
}

const isUrl = (value: unknown): boolean => URL.canParse(String(value))
const isDate = (value: unknown): boolean => /^\d{4}-\d\d-\d\d/.test(String(value)) && !Number.isNaN(Date.parse(String(value)))
const isMail = (value: unknown): boolean => /^[a-z0-9._-]{1,64}@example\.com$/.test(String(value))
const isPhone = (value: unknown): boolean => /555-?01\d\d$/.test(String(value))
const isPath = (value: unknown): boolean => /^\/[^/\s]+$/.test(String(value))
const isUuid = (value: unknown): boolean => /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/.test(String(value))

/** A field of an account, what it holds, what tells whether the value that takes its place is valid, and its storage type. */
const FIELDS: Array<[string, unknown, (value: never) => boolean, string?]> = [
  ['field_site', 'https://sam.planted.test/me?x=1', isUrl],
  ['field_site', { uri: 'http://sam.planted.test/', title: 'Sam', options: [] }, ({ uri, title, options }: { uri: string, title: string, options: unknown }) => uri.startsWith('http://example.com/') && title === 'redacted' && Array.isArray(options), 'link'],
  ['field_site', { uri: 'internal:/people/sam', resolvable_uri: '/people/sam' }, ({ uri, resolvable_uri: path }: Record<string, string>) => isUrl(uri) && uri!.startsWith('internal:/') && isPath(path)],
  ['field_file', 'public://sam.pdf', (value: string) => value.startsWith('public://') && !value.includes('sam')],
  ['field_home', '//sam.planted.test/me', (value: string) => value.startsWith('//example.com/')],
  ['field_links', [{ href: 'sam.planted.test' }, { url: '#sam' }, { url: '?by=sam' }], ([one, two, three]: Array<Record<string, string>>) => isUrl(one!.href) && /^#\S+$/.test(two!.url!) && /^\?\S+$/.test(three!.url!)],
  ['field_write', 'mailto:sam@planted.test', (value: string) => value.startsWith('mailto:') && isMail(value.slice(7))],
  ['field_ring', 'tel:+442079460958', (value: string) => value.startsWith('tel:+') && isPhone(value)],
  ['field_chat', 'matrix:sam', (value: string) => isUrl(value) && value.startsWith('matrix:')],
  ['field_picture', 'data:image/png;base64,AAAA', (value: string) => value === 'data:,'],
  ['field_profile', '/people/sam-planted', isPath],
  ['field_reach', 'sam@planted.test', isMail],
  ['field_reach', { value: 'sam@planted.test' }, ({ value }: { value: string }) => isMail(value), 'email'],
  ['field_phone', '01632 960123', isPhone],
  ['field_line', '+44 20 7946 0958', (value: string) => value.startsWith('+') && isPhone(value), 'telephone'],
  ['field_mobile', '2079460958', isPhone],
  ['field_born', '1980-02-03', (value: string) => isDate(value) && value.length === 10],
  ['field_met', '1980-02-03T04:05:06-07:00', (value: string) => isDate(value) && value.length === 25],
  ['field_met', '1980-02-03T04:05:06.123Z', (value: string) => isDate(value) && value.endsWith('.000Z')],
  ['field_away', { value: '2026-01-02T03:04:05', end_value: '2026-02-03T04:05:06' }, ({ value, end_value: end }: Record<string, string>) => isDate(value) && isDate(end) && Date.parse(value!) <= Date.parse(end!), 'daterange'],
  ['field_away', '1 May', isDate, 'datetime'],
  ['field_seen', 1767225600, (value: number) => Number.isInteger(value), 'timestamp'],
  ['field_age', 44, (value: number) => Number.isInteger(value)],
  ['field_score', '12.50', (value: string) => value === '0.00', 'decimal'],
  ['field_count', '44', (value: string) => value === '0'],
  ['field_news', true, (value: boolean) => value],
  ['field_reads', 'cooking', (value: string) => value === 'cooking', 'list_string'],
  ['field_level', 3, (value: number) => value === 3, 'list_integer'],
  ['field_reads', ['cooking', 'music'], (value: string[]) => value.join() === 'cooking,music', 'list_string'],
  ['field_about', { value: '<p>I am Sam.</p>', format: 'full_html', processed: '<p>I am Sam.</p>', summary: 'Sam' }, (value: Record<string, string>) => JSON.stringify(value) === '{"value":"Redacted.","format":"full_html","processed":"<p>Redacted.</p>","summary":"redacted"}'],
  ['field_about', { value: 'I am Sam.', format: 'plain' }, ({ value, format }: Record<string, string>) => value === 'Redacted.' && format === 'plain'],
  ['metatag', [
    { tag: 'meta', attributes: { name: 'title', content: 'Sam Planted' } }, { tag: 'meta', attributes: { property: 'og:url', content: 'https://planted.test/sam' } },
    { tag: 'link', attributes: { rel: 'canonical', href: 'https://planted.test/sam' } }, { tag: 'meta', attributes: { name: 'robots', content: 'noindex' } },
  ], (tags: Array<{ tag: string, attributes: Record<string, string> }>) => tags.map(({ tag }) => tag).join() === 'meta,meta,link,meta' && tags[0]!.attributes.name === 'title' && tags[0]!.attributes.content === 'redacted' &&
    tags[1]!.attributes.property === 'og:url' && isUrl(tags[1]!.attributes.content) && tags[2]!.attributes.rel === 'canonical' && isUrl(tags[2]!.attributes.href) && tags[3]!.attributes.content === 'noindex'],
  ['field_meta', '{"title":"Sam Planted","canonical":"https://planted.test/sam"}', (value: string) => { const { title, canonical } = JSON.parse(value) as Record<string, string>; return title === 'redacted' && isUrl(canonical) }],
  ['field_place', { country_code: 'AU', administrative_area: 'NSW', locality: 'Planted', address_line1: '1 Planted Street', postal_code: '2000', family_name: 'Planted' }, (value: Record<string, string>) => value.country_code === 'AU' && value.administrative_area === 'NSW' && value.locality === 'Example Town' && value.postal_code === '00000' && value.family_name === 'user-12'],
  ['field_speaks', { language: 'pt-br', country: 'BR', label: 'Sam' }, (value: Record<string, string>) => value.language === 'pt-br' && value.country === 'BR' && value.label === 'redacted'],
  ['field_price', { number: '10.00', currency_code: 'EUR' }, ({ number, currency_code: code }: Record<string, string>) => number === '0.00' && code === 'EUR'],
  ['field_ref', '0a1b2c3d-0a1b-4a1b-8a1b-0a1b2c3d4e5f', isUuid],
  ['field_from', '198.51.100.7', (value: string) => isIP(value) === 4 && value.startsWith('192.0.2.')],
  ['field_from', '2a00:1450:4009::200e', (value: string) => isIP(value) === 6 && value.startsWith('2001:db8:')],
  ['field_tint', '#1a2B3c', (value: string) => value === '#000000'],
  ['field_where', { timezone: 'Europe/Paris' }, ({ timezone }: Record<string, string>) => timezone === 'UTC'],
  ['field_note', '[Grows beans', (value: string) => value === 'redacted'],
  ['field_note', 'Grows beans', (value: string) => value === 'redacted', 'string'],
  ['field_node', 'entity:node/5', (value: string) => value === 'entity:node/5', 'link'],
  ['field_node', 'entity:media/0a1b2c3d-0a1b-4a1b-8a1b-0a1b2c3d4e5f?view=full#top', (value: string) => value.startsWith('entity:media/0a1b2c3d-'), 'link'],
  ['field_node', 'entity:Sam', (value: string) => value !== 'entity:Sam'],
]

describe('a value that is made up', () => {
  it.each(FIELDS)('is valid for %s: %j', (field, given, isValid, storage) => {
    const { value, changes } = replace(field, given, { storage })
    expect(isValid(value as never), JSON.stringify(value)).toBe(true)
    expect(JSON.stringify(value)).not.toMatch(/sam|planted/i)
    expect(changes.filter((change) => losesForm(change, storage))).toEqual([])
    expect(replace(field, given, { storage }).value).toEqual(value)
    // The value is made from the place, so a second person's is made in the same way.
    expect(JSON.stringify(replace(field, given, { storage, key: '13' }).value).length).toBe(JSON.stringify(value).length)
  })

  const makes = Object.keys(REPLACERS).filter((name) => name !== 'keep') as Replacer[]
  it.each(makes)('is valid for each of those fields by the rule %s', (replacer) => {
    const place = { type: 'user--user', key: '12', name: 'user-12' }
    for (const [field, original, , storage] of FIELDS) {
      const replacement = REPLACERS[replacer](original, { ...place, field, storage })
      expect(losesForm({ field, replacer, original, replacement }, storage), `${field} ${JSON.stringify(original)} ${JSON.stringify(replacement)}`).toBe(false)
    }
  })

  it('is one of its own for each link of a field, and for each account', () => {
    const links = ['https://planted.test/a', 'https://planted.test/b']
    const made = [...replace('field_sites', links).value as string[], ...replace('field_sites', links, { key: '13' }).value as string[]]
    expect(new Set(made).size).toBe(4)
  })

  it('is not made of a field whose name fits a rule and whose value does not', () => {
    expect(replace('field_by_email', 'weekly', { kind: undefined, storage: 'list_string' }).value).toBe('weekly')
    expect(replace('field_contact_email', 'https://planted.test/contact', { kind: undefined }).value).toMatch(/^https:\/\/example\.com\//)
  })

  it('is one word for a secret, whatever that looks like', () => {
    expect(replace('field_api_token', '00000000-0000-4000-8000-000000000001').value).toBe('redacted')
  })
})

describe('a reference to an entity or a route', () => {
  it.each(['entity:node/5', 'entity:node/5?a=b#c', 'entity:user_role/content.editor-1', 'route:<front>', 'route:<nolink>', 'route:entity.node.canonical;node=5', 'route:system.admin?a=b', 'route:view.blog.page_1#top'])('stays as it is: %s', (value) => {
    expect(replace('field_link', { uri: value }).value).toEqual({ uri: value })
  })

  it.each(['entity:Alice', 'entity:alice', 'Entity:Alice Smith', 'route:Alice', 'route:alice', 'entity:node/5 by Alice', 'entity:Alice/Smith', 'route:Alice.Smith'])('is not a name that only starts like one: %s', (value) => {
    const { value: name, changes } = replace('name', value)
    expect(name).toBe('user-12')
    expect(changes).toHaveLength(1)
    expect(JSON.stringify(replace('field_about', value).value)).not.toMatch(/alice/i)
  })
})

describe('a choice from a list', () => {
  it('is told of where a rule would have replaced it, and nothing else is', () => {
    expect(replace('field_reads', 'cooking', { storage: 'list_string' })).toMatchObject({ changes: [], choices: [{ field: 'field_reads', by: 'kind', rule: 'user.*' }] })
    for (const [field, value, storage] of [['field_reads', null, 'list_string'], ['field_reads', [], 'list_string'], ['field_note', 'Grows', 'string'], ['field_news', true, 'boolean'], ['preferred_langcode', 'fr', 'language']] as const) {
      expect(replace(field, value, { storage }).choices, field).toEqual([])
    }
  })

  it('stays when a rule of the config is to redact it, and goes when that is to have null', () => {
    const rules = (action: 'redact' | 'null' | 'keep') => ({ fields: { 'user--user.field_reads': action } })
    expect(replace('field_reads', 'cooking', { storage: 'list_string', rules: rules('redact') })).toMatchObject({ value: 'cooking', choices: [{ by: 'config' }] })
    expect(replace('field_reads', 'cooking', { storage: 'list_string', rules: rules('null') })).toMatchObject({ value: null, choices: [] })
    expect(replace('field_reads', 'cooking', { storage: 'list_string', rules: rules('keep') }).choices).toEqual([])
  })

  it('is told of by its property where the rule is for one', () => {
    const { value, choices } = replace('field_place', { country_code: 'GB' }, { kind: undefined, rules: { fields: { '*.field_place.country_code': 'redact' } } })
    expect(value).toEqual({ country_code: 'GB' })
    expect(choices).toMatchObject([{ field: 'field_place', property: 'country_code' }])
  })

  it('is told of for each property that keeps its value, whatever becomes of the others', () => {
    const place = { country_code: 'GB', langcode: 'en', label: 'Sam' }
    const told = (fields: NonNullable<SanitizeRules['fields']>, value: unknown = place) => {
      const { changes, choices } = replace('field_place', value, { kind: 'comment', rules: { fields } })
      return { changes: changes.map(({ property, rule }) => `${property} ${rule}`), choices: choices.map(({ property, rule }) => `${property} ${rule}`) }
    }
    const [country, language, label] = ['country_code', 'langcode', 'label'].map((name) => `*.field_place.${name}`) as [string, string, string]
    expect(told({ [country]: 'redact', [language]: 'keep' })).toEqual({ changes: [], choices: [`country_code ${country}`] })
    expect(told({ [country]: 'redact', [language]: 'redact' }).choices).toEqual([`country_code ${country}`, `langcode ${language}`])
    // One that is replaced is a change, and says nothing of the one beside it.
    expect(told({ [label]: 'redact', [country]: 'redact', [language]: 'keep' })).toEqual({ changes: [`label ${label}`], choices: [`country_code ${country}`] })
    expect(told({ [country]: 'redact' }, [place, { ...place, country_code: 'FR' }]).choices).toEqual([`country_code ${country}`])
  })

  it('is told of for the whole field where no rule for a property has it', () => {
    const rules = (language: 'keep' | 'null') => ({ fields: { '*.field_place': 'redact', '*.field_place.langcode': language } as const })
    const told = (language: 'keep' | 'null', value: unknown) => replace('field_place', value, { kind: 'comment', rules: rules(language) }).choices.map(({ property }) => property)
    expect(told('keep', { country_code: 'GB', langcode: 'en' })).toEqual([undefined])
    expect(told('keep', { langcode: 'en' })).toEqual([])
    expect(told('null', { country_code: 'GB', langcode: 'en' })).toEqual([undefined])
  })
})

describe('the storage type of a field', () => {
  it('is told by its field too, where no storage was read', () => {
    const line = resource('field_config--field_config', 'f', { entity_type: 'node', field_name: 'field_line', field_type: 'telephone' })
    expect(storageTypes([line])!('node--page', 'field_line')).toBe('telephone')
  })
})

describe('the originals', () => {
  const soughtOf = (field: string, value: unknown, rules: SanitizeRules = {}): Array<[string, string]> => {
    const { given, changes } = replace(field, value, { rules })
    const originals = createOriginals()
    originals.add(given as Resource, changes, true)
    return originals.sorted(vocabularyOf([], () => false)).sought.map(({ text, replacement }) => [text, replacement])
  }

  it('are looked for one by one where a text holds JSON', () => {
    expect(soughtOf('field_meta', '{"title":"Sam Planted"}')).toContainEqual(['Sam Planted', 'redacted'])
  })

  it('get a valid value elsewhere when their own field became null', () => {
    const rules = { fields: { 'user--user.field_x': 'null' as const } }
    expect(soughtOf('field_x', ['https://planted.test/sam', 'sam@planted.test', '/people/sam 1', 'Sam Planted'], rules)).toEqual([
      ['https://planted.test/sam', 'https://example.com/redacted'], ['sam@planted.test', 'redacted@example.com'], ['/people/sam 1', 'redacted'], ['Sam Planted', 'redacted'],
    ])
  })
})
