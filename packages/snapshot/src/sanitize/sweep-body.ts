// Takes the sweep through a whole body: which strings of it are looked at, and the place each hit is counted under.
import type { Access, Resource } from 'decoupled-drupal-mock'
import { freeKey, isFields, isIdentifier, isResource } from './document.ts'
import type { Fields } from './document.ts'
import { printed } from './looks.ts'
import { isMachineName, plainName } from './names.ts'
import type { Part, Sweeper } from './sweep.ts'
import type { ReadingRules } from './unpublished.ts'

/** What the sweep has to know of a resource. */
export interface SweepRules {
  sweeper: Sweeper
  /** Whether a resource is a configuration entity, where a name stays as it can be the name of anything. */
  isConfig: (resource: Resource) => boolean
  /** Whether a rule of the config keeps a field, or one property of it, which is then not looked at. */
  keeps: (type: string, field: string, property?: string) => boolean
}

/** The families of the recorded routes, by how their path starts below a language's prefix. */
const FAMILIES: Array<[RegExp, string]> = [
  [/^\/router\//, 'router'], [/^\/(jsonapi\/menu_items|system\/menu)\//, 'menus'], [/^\/jsonapi\/views\//, 'views'], [/^\/jsonapi(\/|$)/, 'JSON:API'], [/^\/canvas\//, 'Canvas'],
]

/**
 * The family of a recorded route. A path is not named in the report, as it can have a name in it.
 *
 * @param key - The route's key or path.
 * @param prefixes - The URL prefixes of the languages.
 */
export const routeFamily = (key: string, prefixes: string[]): string => {
  const path = key.replace(/^[A-Z]+ /, '')
  const prefix = prefixes.find((name) => name && path.startsWith(`/${name}/`))
  const below = prefix ? path.slice(prefix.length + 1) : path
  return FAMILIES.find(([pattern]) => pattern.test(below))?.[1] ?? 'other routes'
}

/** The attributes of a file that say where its bytes are. */
const FILE_FIELDS = ['uri', 'filename']

/** Which part of a snapshot a field is. */
const partOf = ({ type }: Resource, field: string, config: boolean): Part => config ? 'configuration' : type.startsWith('file--') && FILE_FIELDS.includes(plainName(field)) ? 'file' : 'content'

/**
 * A copy of a body with the originals in it replaced. The type, the id and the internal ids of what it names stay.
 *
 * @param body - A body, or a part of one.
 * @param place - What a hit outside a resource is counted under.
 * @param rules - The sweeper, and what it passes over.
 */
export const sweepBody = (body: unknown, place: string, { sweeper, isConfig, keeps }: SweepRules): unknown => {
  const sweep = (value: unknown, at: string, part: Part): unknown => {
    if (typeof value === 'string') return sweeper.text(value, at, part)
    if (typeof value === 'number') return sweeper.text(String(value), at, part) === String(value) ? value : 0
    if (Array.isArray(value)) return value.map((item) => sweep(item, at, part))
    if (!isFields(value)) return value
    if (isResource(value)) return sweepResource(value)
    return sweepFields(value, at, part)
  }
  const sweepFields = (value: Fields, at: string, part: Part, isKept: (key: string) => boolean = () => false): Fields => {
    const named = isIdentifier(value)
    return sweepKeys(value, at, part, (key, item) => (named && (key === 'type' || key === 'id')) || key.startsWith('drupal_internal__') || isKept(key) ? item : sweep(item, at, part))
  }
  /** Sweeps the value of an attribute, but for the properties that a rule keeps. Each item of a list has them. */
  const sweepAttribute = (value: unknown, at: string, part: Part, isKept: (property: string) => boolean): unknown => {
    if (Array.isArray(value)) return value.map((item) => sweepAttribute(item, at, part, isKept))
    return isFields(value) && !isResource(value) ? sweepFields(value, at, part, isKept) : sweep(value, at, part)
  }
  /** A key can be an address, or a path with a name in it. Two that become the same are numbered. */
  const sweepKeys = (value: Fields, at: string, part: Part, item: (key: string, value: unknown) => unknown, stays: (key: string) => boolean = () => false): Fields => {
    const copy: Fields = {}
    for (const [key, one] of Object.entries(value)) {
      copy[freeKey(copy, !stays(key) && sweeper.holds(key) ? sweeper.text(key, at, part) : key)] = item(key, one)
    }
    return copy
  }
  const sweepResource = (resource: Resource): Resource => {
    const { type } = resource
    const config = isConfig(resource)
    const content = config ? 'configuration' : 'content'
    const place = printed(type)
    const fields = (values: Fields, item: (field: string, value: unknown, at: string, part: Part) => unknown): Fields => sweepKeys(values, place, content, (field, value) =>
      field.startsWith('drupal_internal__') || keeps(type, field) ? value : item(field, value, `${place}.${printed(field)}`, partOf(resource, field, config)), isMachineName)
    return Object.fromEntries(Object.entries(resource).map(([key, value]) => {
      if (key === 'type' || key === 'id') return [key, value]
      if (key === 'attributes' && isFields(value)) return [key, fields(value, (field, one, at, part) => sweepAttribute(one, at, part, (property) => keeps(type, field, property)))]
      if (key === 'relationships' && isFields(value)) return [key, fields(value, (_, one, at, part) => sweep(one, at, part))]
      return [key, sweep(value, `${place}.${printed(key)}`, content)]
    })) as unknown as Resource
  }
  return sweep(body, place, 'content')
}

/**
 * A copy of what a visitor may read of each type, swept but for the rules beside it for who reads what is unpublished.
 * Those name permissions, which are the site's own words, and an account can be called the same.
 *
 * @param body - The record of one language.
 * @param rules - The sweeper, and what it passes over.
 */
export const sweepAccess = (body: Record<string, Access & { unpublished?: ReadingRules }>, rules: SweepRules): Record<string, Access> => {
  const governing = Object.values(body).map(({ unpublished }) => unpublished)
  const swept = sweepBody(Object.fromEntries(Object.entries(body).map(([type, { unpublished: _, ...access }]) => [type, access])), 'access', rules) as Record<string, Access>
  // By its place, as the sweep keeps the order.
  return Object.fromEntries(Object.entries(swept).map(([type, access], index) => [type, governing[index] ? { ...access, unpublished: governing[index] } : access]))
}
