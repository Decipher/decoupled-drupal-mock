// Replaces the values of one resource. The resource that was read is left as it was, and nothing is written or printed.
// Which resources there are, and which are dropped, is for the caller.
import type { Resource, ResourceIdentifier } from 'decoupled-drupal-mock'
import { redactConfig } from './config-values.ts'
import type { RedactedConfig } from './config-values.ts'
import { builtInRule } from './field-rules.ts'
import type { FieldChoice, StorageOf } from './field-rules.ts'
import { plainName } from './names.ts'
import { configFieldRule } from './policy.ts'
import type { FieldAction, Kind, Policy } from './policy.ts'
import { hasFixed, isAddressPart } from './value-forms.ts'
import { REPLACERS } from './values.ts'
import type { Place, Replacer } from './values.ts'

/** What the replacements of a snapshot are made with. */
export interface Replacements {
  policy: Policy
  /** The kind of each type, as `decideType` gives it. */
  kindOf: (type: string) => Kind | undefined
  /** The stable key of each resource, from `stableKeys`. */
  keyOf: (resource: ResourceIdentifier) => string
  /** The storage type of each field, from `storageTypes`. None when no field storage was read. */
  storageOf?: StorageOf | undefined
  /** Whether a resource is a configuration entity, which only loses its secrets and addresses. */
  isConfig?: (resource: Resource) => boolean
}

/** A value that was replaced. It holds the original, so it must not be written or printed. */
export interface Change extends FieldChoice {
  field: string
  /** Set when the rule was for one property of the field. The values are still those of the whole field. */
  property?: string
  /** Where in a value of configuration the replaced ones are, by their keys. */
  paths?: string[]
  original: unknown
  replacement: unknown
}

/** A field that a rule was for and that keeps its value, as no made-up one is valid there. */
export interface Choice extends FieldChoice { field: string, property?: string }

/** What the made-up names of a kind begin with. Any other resource takes the first part of its type. */
const NAMES: Partial<Record<Kind, string>> = { user: 'user', comment: 'visitor', membership: 'member' }

const same = (one: unknown, other: unknown): boolean => JSON.stringify(one) === JSON.stringify(other)

/** The way to make up a value for a field, from the built-in rules when they know the field. */
const faked = (built: FieldChoice | undefined, field: string): Replacer => {
  if (built && built.replacer !== 'null' && built.replacer !== 'redact') return built.replacer
  return /(phone|mobile|fax)(_number)?$/.test(plainName(field)) ? 'telephone' : 'sample'
}

interface Subject { policy: Policy, kind: Kind | undefined, config: boolean, place: Omit<Place, 'field' | 'storage'>, storageOf: StorageOf | undefined }

const placeOf = ({ place, storageOf }: Subject, field: string): Place => ({ ...place, field, storage: storageOf?.(place.type, field) })

/** What a rule for a property did: whether it changed the value, and whether that has a part no made-up one fits. */
interface PropertyUse { property: string, rule: FieldChoice, changed: boolean, fixed: boolean }

/** Applies the rules a config has for the properties of a field, over what the rule for the field gave. */
const withProperties = (subject: Subject, field: string, original: unknown, replaced: unknown, used: (use: PropertyUse) => void): unknown => {
  if (Array.isArray(original) && Array.isArray(replaced)) return original.map((item, index) => withProperties(subject, field, item, replaced[index], used))
  if (typeof original !== 'object' || original === null || typeof replaced !== 'object' || replaced === null) return replaced
  return Object.fromEntries(Object.entries(replaced).map(([property, value]) => {
    const rule = configFieldRule(subject.policy, subject.place.type, field, property)
    if (!rule) return [property, value]
    const item = (original as Record<string, unknown>)[property]
    const place = { ...placeOf(subject, field), field: `${field}.${property}`, property }
    const replacer = rule.action === 'fake' ? faked(builtInRule(property), property) : rule.action
    // A part of an address is made up as it is in a whole one.
    const part = rule.action === 'fake' && isAddressPart(property)
    const made = part ? (REPLACERS.address({ [property]: item }, place) as Record<string, unknown>)[property] : REPLACERS[replacer](item, place)
    used({ property, rule: { by: 'config', rule: rule.rule, replacer }, changed: !same(item, made), fixed: hasFixed(item, place) })
    return [property, made]
  }))
}

const chosen = (action: FieldAction, rule: string, built: FieldChoice | undefined, field: string): FieldChoice =>
  ({ by: 'config', rule, replacer: action === 'fake' ? faked(built, field) : action })

const secretsOf = ({ paths }: RedactedConfig): FieldChoice | undefined => paths.length ? { by: 'configuration', rule: 'secrets', replacer: 'redact' } : undefined

/** Replaces the value of one field. It gives what was replaced, and each rule that left a value as it was as no made-up one fits. */
const changeOf = (subject: Subject, field: string, original: unknown): { change: Change | undefined, choices: Choice[] } => {
  const { policy, kind, config } = subject
  const place = placeOf(subject, field)
  const built = builtInRule(field, kind, place.storage)
  const rule = configFieldRule(policy, place.type, field)
  // An address in configuration has one form wherever it is, so the rule for a field's name does not come first there.
  const secrets = config && !rule && (!built || built.rule === 'email') ? redactConfig(original, field) : undefined
  // An account that is not anonymised keeps every value but those a config names.
  const choice = secrets ? secretsOf(secrets) : rule ? chosen(rule.action, rule.rule, built, field) : kind === 'user' && !policy.users.anonymise ? undefined : built
  const whole = secrets ? secrets.value : choice ? REPLACERS[choice.replacer](original, place) : original
  const uses: PropertyUse[] = []
  const replacement = withProperties(subject, field, original, whole, (use) => { uses.push(use) })
  const own = new Set(uses.map(({ property }) => property))
  const stays = new Map(uses.filter(({ rule: { replacer }, changed, fixed }) => replacer !== 'keep' && !changed && fixed).map(({ property, rule: used }) => [property, used]))
  const choices: Choice[] = [
    // A property with a rule of its own is not the field's any more.
    ...(choice && choice.replacer !== 'keep' && same(original, whole) && hasFixed(original, place, own) ? [{ field, ...choice }] : []),
    ...[...stays].map(([property, used]) => ({ field, property, ...used })),
  ]
  if (same(original, replacement)) return { change: undefined, choices }
  if (choice && !same(original, whole)) return { change: { field, ...choice, ...(secrets ? { paths: secrets.paths } : {}), original, replacement }, choices }
  const last = uses.findLast(({ changed }) => changed)!
  return { change: { field, property: last.property, ...last.rule, original, replacement }, choices }
}

type Relationships = NonNullable<Resource['relationships']>

/** Whether a relationship is a picture or another file of an account. */
const isAccountFile = (name: string, data: ResourceIdentifier[]): boolean => plainName(name) === 'user_picture' || data.some(({ type }) => type === 'file--file')

/** Whether a rule of the config empties a relationship, as any that does not keep it does. */
export const emptiesLink = (action: FieldAction | undefined): boolean => action !== undefined && action !== 'keep'

const linkOf = ({ policy, kind, place }: Subject, field: string, { data }: Relationships[string]): Change | undefined => {
  const targets = [data ?? []].flat()
  if (!targets.length) return undefined
  const rule = configFieldRule(policy, place.type, field)
  const emptied = rule ? emptiesLink(rule.action) : kind === 'user' && policy.users.anonymise && isAccountFile(field, targets)
  if (!emptied) return undefined
  const from: FieldChoice = rule ? { by: 'config', rule: rule.rule, replacer: 'null' } : { by: 'kind', rule: 'user.files', replacer: 'null' }
  return { field, ...from, original: data, replacement: Array.isArray(data) ? [] : null }
}

/**
 * Replaces the values of a resource that the rules name. Its id and links stay, and so does every relationship but an
 * account's own files. A rule of the config that does anything but keep a relationship empties it.
 *
 * @param resource - A resource, as the site gave it.
 * @param replacements - What the replacements are made with.
 * @returns A copy with the values replaced, each value that was, and the fields a rule was for that keep a choice from a
 *   list or a code.
 */
export const replaceValues = (resource: Resource, { policy, kindOf, keyOf, storageOf, isConfig }: Replacements): { resource: Resource, changes: Change[], choices: Choice[] } => {
  const { type } = resource
  const kind = kindOf(type)
  const key = keyOf(resource)
  const subject: Subject = { policy, kind, config: isConfig?.(resource) ?? false, storageOf, place: { type, key, name: `${(kind && NAMES[kind]) ?? type.split('--')[0]}-${key}` } }
  const found = Object.entries(resource.attributes ?? {}).map(([field, value]) => changeOf(subject, field, value))
  const values = found.flatMap(({ change }) => change ?? [])
  const links = Object.entries(resource.relationships ?? {}).flatMap(([field, link]) => linkOf(subject, field, link) ?? [])
  const copy = { ...resource }
  if (values.length) copy.attributes = { ...resource.attributes, ...Object.fromEntries(values.map(({ field, replacement }) => [field, replacement])) }
  if (links.length) copy.relationships = { ...resource.relationships, ...Object.fromEntries(links.map(({ field, replacement }) => [field, { ...resource.relationships![field]!, data: replacement as null | [] }])) }
  return { resource: copy, changes: [...values, ...links], choices: found.flatMap(({ choices }) => choices) }
}
