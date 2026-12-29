// Makes the values a snapshot holds in place of the site's own. Each is made from the type, the key and the field, and
// from the kind of JSON value it stands in for. It must not be made from the original, by a hash or in any other way.
import { createHash } from 'node:crypto'
import { plainName } from './names.ts'

/** Where a value is. */
export interface Place {
  /** The type, as the site names it. */
  type: string
  /** The stable key of the resource. */
  key: string
  /** The field, and the property when a rule is for one. */
  field: string
  /** The made-up name of the resource, such as `user-12`. */
  name: string
}

export type Replace = (value: unknown, place: Place) => unknown

type Fields = Record<string, unknown>
/** What takes the place of a string. The property is the one it is in, or none for the value of the field. */
type Leaf = (text: string, property: string | undefined) => unknown

const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value)

const isText = (value: Fields): boolean => ['value', 'format', 'processed'].every((name) => Object.hasOwn(value, name))

/**
 * A value of the same JSON shape, with each string replaced. What is null or an empty string holds nothing, and stays.
 *
 * @param value - The original.
 * @param leaf - What gives the replacement of a string.
 * @param property - The property the value is in.
 */
const shaped = (value: unknown, leaf: Leaf, property?: string): unknown => {
  if (typeof value === 'string') return value && leaf(value, property)
  if (typeof value === 'number') return 0
  if (Array.isArray(value)) return value.map((item) => shaped(item, leaf, property))
  if (!isFields(value)) return value
  const text = isText(value)
  return Object.fromEntries(Object.entries(value).map(([name, item]) => {
    if (text && name === 'format') return [name, item]
    if (text && (name === 'value' || name === 'processed')) return [name, item && (name === 'value' ? 'Redacted.' : '<p>Redacted.</p>')]
    return [name, shaped(item, leaf, name)]
  }))
}

const redacted = (): string => 'redacted'

/** Whether a string is what the field is for, and not one of the properties beside it. */
const isMain = (property: string | undefined): boolean => property === undefined || property === 'value'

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

const addresses = (value: unknown, box: string): unknown => {
  const next = numbered('.')
  return shaped(value, (_, property) => isMain(property) ? `${next(box)}@example.com` : redacted())
}

const fixed = (text: string): Replace => (value) => shaped(value, () => text)

/** The parts of a postal address that are kept: they are codes that say how the rest is laid out. */
const ADDRESS_KEPT = ['langcode', 'country_code', 'administrative_area']
const ADDRESS: ReadonlyMap<string, string> = new Map([
  ['given_name', 'Sample'], ['additional_name', 'Sample'], ['address_line1', '1 Example Street'], ['address_line2', 'Example Building'], ['address_line3', 'Example Building'],
  ['locality', 'Example Town'], ['dependent_locality', 'Example Town'], ['postal_code', '00000'], ['sorting_code', '00000'],
])

const addressPart = (text: string, property: string, { name }: Place): string => {
  const part = plainName(property)
  if (ADDRESS_KEPT.includes(part)) return text
  if (part === 'family_name' || part === 'organization') return name
  return ADDRESS.get(part) ?? redacted()
}

const names = (value: unknown, name: string): unknown => {
  const next = numbered('-')
  return shaped(value, () => next(name))
}

const EPOCH = '1970-01-01T00:00:00+00:00'

/** Every way a value is replaced. */
export const REPLACERS = {
  /** The site's own value. */
  keep: (value) => value,
  null: () => null,
  /** The same JSON shape with nothing in it. */
  redact: (value) => shaped(value, redacted),
  /** The made-up name of the resource. */
  name: (value, { name }) => names(value, name),
  /** An address from the made-up name, for an account. */
  accountEmail: (value, { name }) => addresses(value, name),
  email: (value, place) => addresses(value, mailbox(place)),
  /** From the range that is kept for documentation. */
  ip: fixed('192.0.2.1'),
  utc: fixed('UTC'),
  /** What Drupal gives for an account that never signed in. */
  epoch: fixed(EPOCH),
  /** From the numbers that are kept for fiction. `e164` is the full form a patched Telephone module adds. */
  telephone: (value) => shaped(value, (_, property) => property === 'e164' ? '+12025550100' : isMain(property) ? '555-0100' : redacted()),
  address: (value, place) => shaped(value, (text, property) => property === undefined ? redacted() : addressPart(text, property, place)),
  /** The path of an account, which often has its name. Its language and id stay. */
  alias: (value) => isFields(value) && Object.hasOwn(value, 'alias') ? { ...value, alias: null } : shaped(value, redacted),
  /** A made-up value for a field that nothing else is known of. A link stays a link and a date a date. */
  sample: (value, { name }) => {
    const next = numbered('-')
    return shaped(value, (text) => {
      if (/^\d{4}-\d\d-\d\d/.test(text)) return text.includes('T') ? EPOCH.slice(0, text.length > 19 ? undefined : 19) : EPOCH.slice(0, 10)
      if (/^[a-z][a-z0-9+.-]*:\S+$/i.test(text)) return `https://example.com/${encodeURIComponent(next(name))}`
      return next(name)
    })
  },
} satisfies Record<string, Replace>

/** The name of a way to replace a value. */
export type Replacer = keyof typeof REPLACERS

/** Whether a property is one of a postal address. */
export const isAddressPart = (property: string): boolean => {
  const part = plainName(property)
  return ADDRESS_KEPT.includes(part) || ADDRESS.has(part) || part === 'family_name' || part === 'organization'
}
