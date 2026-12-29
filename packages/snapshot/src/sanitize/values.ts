// Makes the values a snapshot holds in place of the site's own. Each is made from the type, the key and the field, and
// from the form of the value it stands in for, so that it is valid where that was. It must not be made from what the
// original says, by a hash or in any other way.
import { createHash } from 'node:crypto'
import { isFields } from './document.ts'
import { plainName } from './names.ts'
import { isAddressCode, isDate, mapLeaves, parsedJson } from './value-forms.ts'
import type { FieldPlace, Leaf, ValueForm } from './value-forms.ts'

/** Where a value is. */
export interface Place extends FieldPlace {
  /** The type, as the site names it. */
  type: string
  /** The stable key of the resource. */
  key: string
  /** The made-up name of the resource, such as `user-12`. */
  name: string
}

export type Replace = (value: unknown, place: Place) => unknown

/** Counts the values of one field, so that a second one differs from the first. */
const numbered = (separator: string): ((text: string) => string) => {
  let count = 0
  return (text) => count++ ? `${text}${separator}${count}` : text
}

/** The start of a hash of a place, in so many characters. It has nothing personal in it. */
export const hashOf = ({ type, key, field }: Pick<Place, 'type' | 'key' | 'field'>, length: number): string => createHash('sha256').update(JSON.stringify([type, key, field])).digest('hex').slice(0, length)

/** The longest name an address may have before its `@` is 64 characters. This leaves room for a number. */
const LONGEST = 58

/**
 * The part of an address before the `@`. A type and a field have no dot in them, so two places never share one. What an
 * address cannot hold as it is becomes a hash of the place.
 */
const mailbox = (place: Place): string => {
  const { type, key, field } = place
  const plain = `${type}.${key}.${field}`
  if (plain.length <= LONGEST && /^[a-z0-9_-]+(\.[a-z0-9_-]+)*$/.test(plain)) return plain
  return `redacted.${hashOf(place, 24)}`
}

/** What the values of one field are made with. Each call gives the next one. */
interface Maker {
  /** What stands for a text. */
  text: () => string
  /** The end of a link, which can be in a URL as it is. */
  path: () => string
  address: () => string
  uuid: () => string
}

const makerOf = (place: Place, box = mailbox(place)): Maker => {
  const [name, address, id] = [numbered('-'), numbered('.'), numbered('.')]
  return {
    text: () => 'redacted',
    path: () => encodeURIComponent(name(place.name)),
    address: () => `${address(box)}@example.com`,
    uuid: () => hashOf({ ...place, field: id(place.field) }, 32).replace(/^(.{8})(.{4}).(.{3}).(.{3})(.{12}).*$/, '$1-$2-4$3-8$4-$5'),
  }
}

const EPOCH = '1970-01-01T00:00:00+00:00'

/** The first day there is for a computer, written as the original is. One that was moved by some days could be moved back. */
const madeDate = (text: string): string => isDate(text) ? `${EPOCH.slice(0, 10)}${text.slice(10).replace(/\d/g, '0').replace('-', '+')}` : EPOCH

/** From the numbers that are kept for fiction, about as long as the original. */
const madeTelephone = (text: string): string => {
  if (text.trim().startsWith('+')) return '+12025550100'
  return text.replace(/\D/g, '').length < 10 ? '555-0100' : '202-555-0100'
}

/** A link of the same scheme. One on another host leads to the domain that is kept for examples. */
const madeLink = (text: string, { path, address }: Maker): string => {
  const [scheme = '', slashes] = /^[a-z][a-z0-9+.-]*:(\/\/)?/i.exec(text) ?? []
  const name = scheme.toLowerCase()
  if (name === 'mailto:') return `${scheme}${address()}`
  if (name === 'tel:' || name === 'sms:') return `${scheme}+12025550100`
  if (name === 'data:') return 'data:,'
  if (/^(public|private|temporary):/.test(name)) return `${scheme}${path()}`
  if (name === 'internal:') return `${scheme}/${path()}`
  if (scheme) return slashes ? `${scheme}example.com/${path()}` : `${scheme}${path()}`
  if (text.startsWith('//')) return `//example.com/${path()}`
  return /^[/#?]/.test(text) ? `${text[0]!}${path()}` : `https://example.com/${path()}`
}

const madeIp = (text: string): string => text.includes(':') ? '2001:db8::1' : '192.0.2.1'

/** What stands for a string of each form that has a made-up one. */
const MADE: Record<Exclude<ValueForm, 'fixed' | 'json'>, (text: string, maker: Maker) => string> = {
  text: (_, { text }) => text(),
  address: (_, { address }) => address(),
  telephone: madeTelephone,
  link: madeLink,
  date: madeDate,
  number: (text) => text.replace(/^-?\d+/, '0').replace(/\.\d+$/, (part) => part.replace(/\d/g, '0')),
  uuid: (_, { uuid }) => uuid(),
  ip: madeIp,
  color: (text) => text.replace(/[^#]/g, '0'),
  timezone: () => 'UTC',
}

const ADDRESS: ReadonlyMap<string, string> = new Map([
  ['given_name', 'Sample'], ['additional_name', 'Sample'], ['address_line1', '1 Example Street'], ['address_line2', 'Example Building'], ['address_line3', 'Example Building'],
  ['locality', 'Example Town'], ['dependent_locality', 'Example Town'], ['postal_code', '00000'], ['sorting_code', '00000'],
])

/** What stands for a part of a postal address, or nothing for a property that is none. */
const addressPart = (property: string, { name }: Place): string | undefined => {
  const part = plainName(property)
  return part === 'family_name' || part === 'organization' ? name : ADDRESS.get(part)
}

/** Gives the replacement of a string that a rule knows more of, or nothing for one that is replaced by its form. */
type Special = (text: string, leaf: Leaf) => string | undefined

/** A value of the same shape, with each string and number replaced by one that is valid there. */
const made = (value: unknown, place: Place, maker: Maker, special: Special = () => undefined): unknown => mapLeaves(value, place, (leaf) => {
  const { value: item, form, property, formatted, postal } = leaf
  if (form === 'fixed') return item
  if (typeof item === 'number') return 0
  if (formatted) return formatted === 'value' ? 'Redacted.' : '<p>Redacted.</p>'
  const known = special(item, leaf) ?? (postal ? addressPart(property!, place) : undefined)
  if (known !== undefined) return known
  // The storage type is that of the string, and not of what is in it.
  if (form === 'json') return JSON.stringify(made(parsedJson(item), { ...place, storage: undefined }, maker, special))
  return MADE[form](item, maker)
})

/** Whether a string is what the field is for, and not one of the properties beside it. */
const isMain = ({ property }: Leaf): boolean => property === undefined || property === 'value'

/** Gives a rule's own value where a string has one of some forms and is what the field is for. */
const mainly = (forms: ValueForm[], give: (text: string) => string): Special => (text, leaf) => isMain(leaf) && (leaf.form === 'text' || forms.includes(leaf.form)) ? give(text) : undefined

const addresses = (value: unknown, place: Place, box?: string): unknown => {
  const maker = makerOf(place, box)
  return made(value, place, maker, mainly(['address'], maker.address))
}

/** Every way a value is replaced. */
export const REPLACERS = {
  /** The site's own value. */
  keep: (value) => value,
  null: () => null,
  /** A value of the same shape and form that says nothing. */
  redact: (value, place) => made(value, place, makerOf(place)),
  /** The made-up name of the resource. */
  name: (value, place) => {
    const next = numbered('-')
    return made(value, place, makerOf(place), () => next(place.name))
  },
  /** An address from the made-up name, for an account. */
  accountEmail: (value, place) => addresses(value, place, place.name),
  email: (value, place) => addresses(value, place),
  /** From the range that is kept for documentation. */
  ip: (value, place) => made(value, place, makerOf(place), mainly(['ip'], madeIp)),
  utc: (value, place) => made(value, place, makerOf(place), mainly(['timezone'], () => 'UTC')),
  /** What Drupal gives for an account that never signed in. */
  epoch: (value, place) => made(value, place, makerOf(place), mainly(['date'], madeDate)),
  telephone: (value, place) => made(value, place, makerOf(place), mainly(['telephone'], madeTelephone)),
  address: (value, place) => made(value, place, makerOf(place), (text, { property }) => property === undefined ? undefined : isAddressCode(property) ? text : addressPart(property, place)),
  /** The path of an account, which often has its name. Its language and id stay. */
  alias: (value, place) => isFields(value) && Object.hasOwn(value, 'alias') ? { ...value, alias: null } : made(value, place, makerOf(place)),
  /** A made-up value for a field that nothing else is known of. A text gets the made-up name of the resource. */
  sample: (value, place) => {
    const next = numbered('-')
    const text = (): string => next(place.name)
    return made(value, place, { ...makerOf(place), text, path: () => encodeURIComponent(text()) })
  },
} satisfies Record<string, Replace>

/** The name of a way to replace a value. */
export type Replacer = keyof typeof REPLACERS

const NOWHERE: Place = { type: '', key: '', field: '', name: 'redacted' }

/**
 * What stands in the rest of a snapshot for a string whose own field became null.
 *
 * @param text - The string.
 */
export const standIn = (text: string): string => String(made(text, NOWHERE, makerOf(NOWHERE, 'redacted')))
