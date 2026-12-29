// Finds the fields that were kept and look personal, by their name or by the shape of a value, and the ones whose
// replacement does not fit them. It gives the names of fields and counts, and never a value.
import type { Resource } from 'decoupled-drupal-mock'
import { idOf } from './keys.ts'
import { hasAddress, hasTelephone } from './looks.ts'
import { plainName } from './names.ts'
import type { Change } from './replace.ts'
import { isUnfit } from './value-forms.ts'

/** What makes a field look personal. */
export const LOOKS = { name: 'its name', address: 'an email address in it', telephone: 'a telephone number in it' } as const
export type Look = keyof typeof LOOKS

/** A field that looks personal, and how many resources have a value in it that does. */
export interface PersonalField { field: string, look: Look, count: number }

/** The words of a field's name that tell of a person. */
const PERSONAL_NAME = /(^|_)(first|last|full|family|given|middle|maiden|nick)_?names?(_|$)|(^|_)(surname|e_?mail|mail|phones?|telephone|mobile|cell|fax|address|street|post_?code|zip|birth(day|date)?|date_of_birth|dob|gender|sex|nationality|passport|iban|tax|ssn|salary|contact|whatsapp|facebook|linkedin|twitter)(_|$)/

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

/**
 * Whether a replacement is not valid for its field. The rules make one that is, so this finds a mistake in them.
 *
 * @param change - What the field held and holds now, and the rule for it.
 * @param storage - The storage type of the field, where that is known.
 */
export const losesForm = ({ field, by, replacer, original, replacement }: Pick<Change, 'field' | 'replacer' | 'original' | 'replacement'> & Partial<Change>, storage: string | undefined): boolean =>
  // A secret in configuration becomes one fixed word, whatever it looked like. Nothing can use a made-up one.
  by !== 'configuration' && isUnfit(original, replacement, { field, storage }, replacer === 'name')
