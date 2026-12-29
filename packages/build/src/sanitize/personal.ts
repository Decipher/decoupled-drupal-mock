// Finds the fields that were kept and look personal, by their name or by the shape of a value, and the ones whose
// replacement does not fit them. It gives the names of fields and counts, and never a value.
import type { Resource } from 'decoupled-drupal-mock'
import { idOf } from './keys.ts'
import { plainName } from './names.ts'
import { leavesOf } from './originals.ts'

/** What makes a field look personal. */
export const LOOKS = { name: 'its name', address: 'an email address in it', telephone: 'a telephone number in it' } as const
export type Look = keyof typeof LOOKS

/** A field that looks personal, and how many resources have a value in it that does. */
export interface PersonalField { field: string, look: Look, count: number }

/** The words of a field's name that tell of a person. */
const PERSONAL_NAME = /(^|_)(first|last|full|family|given|middle|maiden|nick)_?names?(_|$)|(^|_)(surname|e_?mail|mail|phones?|telephone|mobile|cell|fax|address|street|post_?code|zip|birth(day|date)?|date_of_birth|dob|gender|sex|nationality|passport|iban|tax|ssn|salary|contact|whatsapp|facebook|linkedin|twitter)(_|$)/

/** An address outside `example.com`. The name of an image such as `logo@2x.png` is none. */
const ADDRESS = /[\w.+-]@(?!example\.com(?!\.?[\w-])|\d+x\.)[\w-]+(\.[\w-]+)*\.[a-z]{2,}/i

/**
 * A number as it is written to be called: with its country or a zero first, and eight digits or more. The one that
 * `REPLACERS` makes up is none.
 */
const TELEPHONE = /(?<![\w.:/+#-])(?!\+12025550100(?!\d))(?:\+\d|\(?0\d)(?:[ ().-]{0,2}\d){6,13}(?![\w-])/

/** Whether a text has an address outside `example.com` in it. */
export const hasAddress = (text: string): boolean => ADDRESS.test(text)

/** Whether a text has something in it that looks like a telephone number. */
export const hasTelephone = (text: string): boolean => TELEPHONE.test(text)

const someText = (value: unknown, fits: (text: string) => boolean): boolean =>
  typeof value === 'string' ? fits(value) : typeof value === 'object' && value !== null && Object.values(value).some((item) => someText(item, fits))

const isEmpty = (value: unknown): boolean => value === null || value === '' || (typeof value === 'object' && !Object.keys(value).length)

/**
 * Finds the fields that look personal.
 *
 * @param resources - The resources as they are written.
 * @param isConfig - Whether a resource is configuration, where the name of a field says nothing of a person.
 * @param isReplaced - Whether the rules replaced a field, whose values are made up.
 */
export const personalFields = (resources: Iterable<Resource>, isConfig: (resource: Resource) => boolean, isReplaced: (field: string) => boolean): PersonalField[] => {
  const found = new Map<string, { field: string, look: Look, ids: Set<string> }>()
  for (const resource of resources) {
    const config = isConfig(resource)
    for (const [name, value] of Object.entries(resource.attributes ?? {})) {
      const field = `${resource.type}.${name}`
      if (isEmpty(value) || typeof value === 'boolean') continue
      const looks: Look[] = [
        ...(!config && !isReplaced(field) && PERSONAL_NAME.test(plainName(name)) ? ['name' as const] : []),
        ...(someText(value, hasAddress) ? ['address' as const] : []),
        ...(!config && someText(value, hasTelephone) ? ['telephone' as const] : []),
      ]
      for (const look of looks) {
        const entry = found.get(`${field} ${look}`) ?? { field, look, ids: new Set<string>() }
        entry.ids.add(idOf(resource))
        found.set(`${field} ${look}`, entry)
      }
    }
  }
  return [...found.values()].map(({ field, look, ids }) => ({ field, look, count: ids.size })).sort((a, b) => a.field < b.field ? -1 : a.field > b.field ? 1 : 0)
}

/** The storage types whose values have a form of their own, which `redacted` is not in. */
const WITH_FORM = new Set(['list_string', 'link', 'uri', 'datetime', 'daterange', 'language', 'color_field_type'])

/** Text with a form: a link, a path, or a date. */
const FORM = /^[a-z][a-z0-9+.-]*:\S+$|^\/\S*$|^\d{4}-\d\d-\d\d/i

/**
 * Whether a replacement is not valid for its field: the word `redacted` where a link, a date or a choice from a list was.
 *
 * @param field - The field's name.
 * @param storage - Its storage type, where that is known.
 * @param original - What it held.
 * @param replacement - What it holds now.
 */
export const losesForm = (field: string, storage: string | undefined, original: unknown, replacement: unknown): boolean => {
  const redacted = replacement === null ? [] : leavesOf(original, replacement).filter((leaf) => leaf.replacement === 'redacted')
  return redacted.length > 0 && (WITH_FORM.has(storage ?? '') || plainName(field) === 'metatag' || redacted.some(({ text }) => FORM.test(text)))
}
