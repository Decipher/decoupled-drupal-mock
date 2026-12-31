// Tells what form each string and number of a field has, such as a link or a date, and whether another value has it too.
// What the site's field storage says of a field comes first, then the value and its key. It must not make up a value.
import { isIP } from 'node:net'
import { isAddress, isSecretKey } from './config-values.ts'
import { isFields } from './document.ts'
import type { Fields } from './document.ts'
import { plainName } from './names.ts'

/**
 * The form of a value. `fixed` is one that no made-up value fits: a choice from a list, a code, a word that says what is
 * beside it, or a reference to an entity. It stays. `text` is anything that no form is known of.
 */
export type ValueForm = 'fixed' | 'text' | 'address' | 'telephone' | 'link' | 'date' | 'number' | 'uuid' | 'ip' | 'color' | 'timezone' | 'json'

/** Which field a value is of. */
export interface FieldPlace {
  /** The field, and the property when a rule is for one. */
  field: string
  /** Set when the value is that of one property of the field. */
  property?: string | undefined
  /** The storage type of the field, when the field storage was read. */
  storage?: string | undefined
}

/** A string or a number in the value of a field. */
export interface Leaf {
  value: string | number
  form: ValueForm
  /** The property it is in, or none for the value of the field. */
  property: string | undefined
  /** The keys that lead to it. */
  path: string[]
  /** Set for a formatted text, and for the HTML that Drupal made of one. */
  formatted?: 'value' | 'processed' | undefined
  /** Set for a part of a postal address that has its country beside it. */
  postal: boolean
}

/** The storage types that hold a choice from a list or a code. */
const CHOICES = new Set(['list_string', 'list_integer', 'list_float', 'dropdown', 'state', 'language', 'country'])

/** The form that a storage type gives the value of its field, and not what is beside it. */
const STORED: ReadonlyMap<string, ValueForm> = new Map([
  ['email', 'address'], ['telephone', 'telephone'], ['link', 'link'], ['uri', 'link'], ['datetime', 'date'], ['daterange', 'date'],
])
const MAIN = new Set(['value', 'end_value', 'uri'])

/** The keys of a code, and what one looks like. A country that is written out is none. */
const CODE_KEY = /^(langcode|lang|language|hreflang|country|country_code|currency|currency_code)$/
const CODE = /^[a-z]{2,3}([_-][a-z0-9]+)*$/i

const URL_KEY = /(^|_)(uri|url|href|src)$/
const TELEPHONE_KEY = /(phone|mobile|fax)(_number)?$|^e164$/
const TIMEZONE_KEY = /^time_?zone$/

const DATE = /^\d{4}-\d\d-\d\d(?:[T ]\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:?\d\d)?)?$/
const UUID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i
const COLOR = /^#(?:[\da-f]{3,4}){1,2}$/i
const NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/
const DIGITS = /^[+(]?\d[\d\s()./-]*$/
/** A link with a scheme, or a path on the site. */
const LINK = /^(?:[a-z][a-z0-9+.-]*:|\/)\S*$/i
/**
 * A link to an entity or a route of the site, which only leads somewhere as it is. It is a type and an id, or the name of
 * a route, which has a dot in it or is one like `<front>`. A person's name can start with the same word.
 */
const REFERENCE = /^(?:entity:[a-z][a-z0-9_]*\/[\w.:-]+|route:(?:<[a-z]+>|[a-z][a-z0-9_-]*(?:\.[\w-]+)+)(?:;[^\s?#]*)?)(?:[?#]\S*)?$/

/** Whether a string is a date as Drupal writes one, with or without a time. */
export const isDate = (text: string): boolean => DATE.test(text)

const digitsIn = (text: string): number => text.replace(/\D/g, '').length

/** The parts of a postal address that are kept: they are codes that say how the rest is laid out. */
const ADDRESS_KEPT = ['langcode', 'country_code', 'administrative_area']
const ADDRESS_PARTS = ['given_name', 'additional_name', 'family_name', 'organization', 'address_line1', 'address_line2', 'address_line3', 'locality', 'dependent_locality', 'postal_code', 'sorting_code']

/** Whether a property is one of a postal address that says whose or where it is. */
export const isAddressPart = (property: string): boolean => ADDRESS_PARTS.includes(plainName(property))
/** Whether a property of a postal address stays. */
export const isAddressCode = (property: string): boolean => ADDRESS_KEPT.includes(plainName(property))

/** The attributes of a tag in the head of a page that say what kind it is, and the kinds whose content is a choice. */
const TAG_WORDS = new Set(['name', 'property', 'rel', 'http-equiv', 'itemprop', 'charset', 'type', 'media', 'sizes'])
const TAG_CHOICE = /^(robots|googlebot|referrer|viewport|og:type|og:locale(:alternate)?|twitter:card|og:(image|video|audio):type)$/

/** An object or a list that a string holds as JSON, or nothing. */
export const parsedJson = (text: string): object | undefined => {
  if (!/^\s*[[{]/.test(text)) return undefined
  try {
    return JSON.parse(text) as object
  } catch {
    return undefined
  }
}

const formOf = (value: string | number, key: string, main: boolean, storage = ''): ValueForm => {
  const name = plainName(key)
  if (CHOICES.has(storage)) return 'fixed'
  if (typeof value === 'number') return 'number'
  if (REFERENCE.test(value) || (CODE_KEY.test(name) && CODE.test(value))) return 'fixed'
  // A secret can look like anything, and nothing reads it.
  if (isSecretKey(name) || isAddressPart(name)) return 'text'
  const stored = main ? STORED.get(storage) : undefined
  if (stored) return stored
  if (TIMEZONE_KEY.test(name)) return 'timezone'
  if (parsedJson(value)) return 'json'
  if (isIP(value)) return 'ip'
  if (URL_KEY.test(name) || LINK.test(value)) return 'link'
  if (isAddress(value)) return 'address'
  if (UUID.test(value)) return 'uuid'
  if (isDate(value)) return 'date'
  if (COLOR.test(value)) return 'color'
  if (DIGITS.test(value) && TELEPHONE_KEY.test(name)) return 'telephone'
  if (NUMBER.test(value)) return 'number'
  return DIGITS.test(value) && digitsIn(value) >= 7 ? 'telephone' : 'text'
}

/** What an object says of the values in it. */
interface Surroundings { fixed: (key: string) => boolean, formatted: boolean, postal: boolean, tag: boolean }

const surroundingsOf = (fields: Fields, inTag: boolean): Surroundings => {
  const formatted = Object.hasOwn(fields, 'value') && Object.hasOwn(fields, 'format')
  const names = new Set(Object.keys(fields).map(plainName))
  const postal = names.has('country_code') && ADDRESS_PARTS.some((part) => names.has(part))
  const tag = typeof fields.tag === 'string' && isFields(fields.attributes)
  const choice = inTag && [fields.name, fields.property].some((name) => TAG_CHOICE.test(String(name)))
  const fixed = (key: string): boolean => (formatted && key === 'format') || (postal && isAddressCode(key)) || (tag && key === 'tag') || (inTag && (TAG_WORDS.has(key) || (choice && key === 'content')))
  return { fixed, formatted, postal, tag }
}

/**
 * A copy of the value of a field with each string and number that a function gives in the place of its own. What is null,
 * an empty string or a boolean says nothing, and stays.
 *
 * @param value - The value. It is left as it was.
 * @param place - Which field it is of.
 * @param change - Gives what takes the place of a string or a number.
 */
export const mapLeaves = (value: unknown, { field, property: only, storage }: FieldPlace, change: (leaf: Leaf) => unknown): unknown => {
  const own = only ?? field
  const leafOf = (item: string | number, property: string | undefined, path: string[], around: Surroundings | undefined): Leaf => {
    const key = property ?? own
    const formatted = around?.formatted && (property === 'value' || property === 'processed') ? property : undefined
    const form = around?.fixed(key) ? 'fixed' : formatted ? 'text' : formOf(item, key, MAIN.has(key) || (property ?? only) === undefined, storage)
    return { value: item, form, property, path, formatted, postal: !!around?.postal }
  }
  const walk = (item: unknown, property: string | undefined, path: string[], around?: Surroundings, inTag = false): unknown => {
    if (typeof item === 'number' || (typeof item === 'string' && item)) return change(leafOf(item, property, path, around))
    if (Array.isArray(item)) return item.map((one, index) => walk(one, property, [...path, String(index)], around, inTag))
    if (!isFields(item)) return item
    const inside = surroundingsOf(item, inTag)
    return Object.fromEntries(Object.entries(item).map(([key, one]) => [key, walk(one, key, [...path, key], inside, inside.tag && key === 'attributes')]))
  }
  return walk(value, undefined, [])
}

const schemeOf = (text: string): string => /^[a-z][a-z0-9+.-]*:/i.exec(text)?.[0].toLowerCase() ?? ''

/** Whether a string can stand where one of a form was. */
const FITS: Record<ValueForm, (text: string, original: string) => boolean> = {
  fixed: (text, original) => text === original,
  text: () => true,
  address: isAddress,
  telephone: (text) => DIGITS.test(text) && digitsIn(text) >= 7,
  link: (text, original) => !/\s/.test(text) && (schemeOf(original) ? schemeOf(text) === schemeOf(original) : /^[/#?]/.test(text) || URL.canParse(text)),
  date: (text, original) => isDate(text) && !Number.isNaN(Date.parse(text)) && (!isDate(original) || text.length === original.length),
  number: (text) => /^-?\d+(\.\d+)?$/.test(text),
  uuid: (text) => UUID.test(text),
  ip: (text, original) => isIP(text) === isIP(original),
  color: (text) => COLOR.test(text),
  timezone: (text) => text === 'UTC' || text.includes('/'),
  json: (text) => !!parsedJson(text),
}

/**
 * Whether a replacement is not valid for its field, as one part of it has not the form that the part it stands for has.
 * Null is valid for any part.
 *
 * @param original - What the field held.
 * @param replacement - What it holds now.
 * @param place - Which field it is.
 * @param free - Whether a rule put a name there. One is valid for whatever was a name before.
 */
export const isUnfit = (original: unknown, replacement: unknown, place: FieldPlace, free: boolean): boolean => {
  let unfit = false
  mapLeaves(original, place, ({ value, form, path }) => {
    const now = path.reduce<unknown>((item, key) => (Object(item) as Fields)[key] ?? null, replacement)
    if (now === null || now === value) return value
    const fits = typeof now === typeof value && (typeof value === 'number' ? form !== 'fixed' : FITS[free && form !== 'fixed' ? 'text' : form](String(now), value))
    unfit ||= !fits
    return value
  })
  return unfit
}

/** Whether a value has a part that no made-up one fits, beside those in some of its properties. */
export const hasFixed = (value: unknown, place: FieldPlace, except: ReadonlySet<string> = new Set()): boolean => {
  let found = false
  mapLeaves(value, place, (leaf) => {
    // The first key that is no place in a list is the property.
    found ||= leaf.form === 'fixed' && !except.has(leaf.path.find((key) => !/^\d+$/.test(key)) ?? '')
    return leaf.value
  })
  return found
}
