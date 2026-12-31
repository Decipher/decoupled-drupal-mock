// The built-in rules for fields: by the kind of resource, by the field's name and by its storage type in Drupal.
// It says how a value is replaced, and must not replace one.
import type { Resource } from 'decoupled-drupal-mock'
import { plainName } from './names.ts'
import type { Kind } from './policy.ts'
import type { Replacer } from './values.ts'

/** What chose the replacement of a field. */
export type ChosenBy = 'config' | 'kind' | 'name' | 'storage' | 'configuration'

export interface FieldChoice { by: ChosenBy, rule: string, replacer: Replacer }

type Names = ReadonlyMap<string, Replacer>

/** The fields of an account that say nothing of who it belongs to. The mock reads the languages to answer it. */
const ACCOUNT_KEPT = ['uid', 'langcode', 'preferred_langcode', 'preferred_admin_langcode', 'status', 'created', 'changed', 'default_langcode', 'roles']

/** The fields of one kind of resource. */
const BY_KIND: Record<Kind, Names> = {
  user: new Map<string, Replacer>([
    ...ACCOUNT_KEPT.map((name): [string, Replacer] => [name, 'keep']),
    ['name', 'name'], ['display_name', 'name'], ['mail', 'accountEmail'], ['init', 'accountEmail'], ['timezone', 'utc'], ['access', 'epoch'], ['login', 'epoch'], ['path', 'alias'],
  ]),
  comment: new Map<string, Replacer>([['name', 'name'], ['homepage', 'null']]),
  membership: new Map<string, Replacer>([['label', 'name']]),
  activity: new Map<string, Replacer>([['field_activity_output_text', 'redact']]),
}

/** The fields of every type, by name. */
const BY_NAME: ReadonlyArray<{ rule: string, fits: RegExp, replacer: Replacer }> = [
  { rule: 'email', fits: /^(mail|init)$|_mail$|email$/, replacer: 'email' },
  { rule: 'ip address', fits: /^(hostname|ip_address|remote_addr)$/, replacer: 'ip' },
  { rule: 'revision log', fits: /^revision_log(_message)?$/, replacer: 'null' },
  { rule: 'session', fits: /^session_id$/, replacer: 'redact' },
]

/** The storage types Drupal gives fields that hold a person's details. */
const BY_STORAGE: Names = new Map<string, Replacer>([['email', 'email'], ['telephone', 'telephone'], ['address', 'address']])

/** What takes the place of a field of an account that no rule knows. Any module can add one, so it is taken to be personal. */
const OF_ACCOUNT: Replacer = 'redact'

/** The built-in rules above as plain data, for the hash that tells one set of rules from another. */
export const FIELD_RULES: readonly unknown[] = [
  Object.entries(BY_KIND).map(([kind, names]) => [kind, [...names]]),
  BY_NAME.map(({ rule, fits, replacer }) => [rule, String(fits), replacer]),
  [...BY_STORAGE],
  OF_ACCOUNT,
]

/**
 * Chooses the built-in rule for a field.
 *
 * @param field - The field or property, as the site names it.
 * @param kind - The kind of resource it is on. None for an account that is to keep its values.
 * @param storage - The storage type of the field, when the field storage was read.
 * @returns The rule, or none for a field that stays as it is.
 */
export const builtInRule = (field: string, kind?: Kind, storage?: string): FieldChoice | undefined => {
  const name = plainName(field)
  const ofKind = kind && BY_KIND[kind].get(name)
  if (ofKind) return ofKind === 'keep' ? undefined : { by: 'kind', rule: `${kind}.${name}`, replacer: ofKind }
  const named = BY_NAME.find(({ fits }) => fits.test(name))
  if (named) return { by: 'name', rule: named.rule, replacer: named.replacer }
  const stored = storage === undefined ? undefined : BY_STORAGE.get(storage)
  if (stored) return { by: 'storage', rule: storage!, replacer: stored }
  return kind === 'user' ? { by: 'kind', rule: 'user.*', replacer: OF_ACCOUNT } : undefined
}

/** Finds the storage type of a field, or nothing when the site has none for it. */
export type StorageOf = (type: string, field: string) => string | undefined

/**
 * Reads the storage type of each field from the site's configuration: that of the storage, or of the field on one type.
 *
 * @param resources - Every resource of the snapshot.
 * @returns The lookup, or nothing when neither was read. Only the rules by name apply then.
 */
export const storageTypes = (resources: Iterable<Resource>): StorageOf | undefined => {
  const byEntity = new Map<string, Map<string, string>>()
  for (const { attributes } of resources) {
    const { entity_type: entity, field_name: field, field_storage_config_type: stored, field_type: storage = stored } = attributes ?? {}
    if (typeof entity !== 'string' || typeof field !== 'string' || typeof storage !== 'string') continue
    byEntity.set(entity, (byEntity.get(entity) ?? new Map<string, string>()).set(plainName(field), storage))
  }
  if (!byEntity.size) return undefined
  return (type, field) => {
    const name = plainName(field)
    const known = byEntity.get(type.split('--')[0]!)
    if (known) return known.get(name)
    // A renamed type does not say which entity type it is. A field of this name that holds details anywhere counts.
    const found = [...byEntity.values()].flatMap((fields) => fields.get(name) ?? [])
    return found.find((storage) => BY_STORAGE.has(storage)) ?? found[0]
  }
}
