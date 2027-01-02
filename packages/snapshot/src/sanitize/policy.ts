// Decides what happens to each resource type: the rules of the config, then the built-in table, then the fallback.
// It reads names and counts, never a value. It must not change a resource, which is the work of replace.ts.
import type { Resource } from 'decoupled-drupal-mock'
import { ConfigError } from '../exit.ts'
import { matches, plainName } from './names.ts'
import { entityOf, readSetting } from './unpublished.ts'
import type { ReadingRules, UnpublishedSetting } from './unpublished.ts'

/** What a snapshot keeps of a type, from the least to the most. `permitted` adds to `seen` the unpublished resources that reading rules cover. */
export const ACTIONS = ['drop', 'seen', 'permitted', 'keep'] as const
export type Action = typeof ACTIONS[number]

/** What a config can ask for a field, from what keeps the least to what keeps the most. */
export const FIELD_ACTIONS = ['null', 'redact', 'fake', 'keep'] as const
export type FieldAction = typeof FIELD_ACTIONS[number]

/** Which accounts a config can keep. */
export type UsersKept = 'referenced' | 'all' | 'none'

/** What a config can ask for the parts of content that nothing points at. */
export type PartsKept = 'keep' | 'drop'

/** The settings a config can give, under `sanitize`. */
export interface SanitizeRules {
  /** An action for each type or pattern, such as `node--*`. */
  types?: Record<string, Action>
  /** An action for each `<type>.<field>` or `<type>.<field>.<property>`. */
  fields?: Record<string, FieldAction>
  users?: {
    /** Which accounts are kept: those a kept resource refers to, which is the default, all of them, or none. */
    keep?: UsersKept
    /** The internal ids of accounts to keep besides. */
    named?: number[]
    /** Whether the accounts lose their names and addresses. True by default. */
    anonymise?: boolean
  }
  files?: {
    /** Whether each public file gets a hash for its name. True by default. */
    hashNames?: boolean
  }
  /** What to do with a part of content, such as a paragraph, that nothing kept refers to. It stays by default. */
  unreferenced?: PartsKept
  /** What to do with one that is held at another revision than the one that is referred to. It stays by default. */
  unreferencedRevisions?: PartsKept
  /** What to do with unpublished content: leave it out, which is the default, keep it with the rules for who reads it, or keep it and add to those rules by entity type. */
  unpublished?: UnpublishedSetting
  /** What to do with unpublished nodes where another module decides who reads a node. They are left out by default. */
  unpublishedWithNodeAccess?: PartsKept
}

/** Kinds of resource that have field rules of their own. */
export type Kind = 'user' | 'comment' | 'membership' | 'activity'

/** Fields that tell a kind of resource apart, whatever its type is called. */
export type Shape = { all: string[] } | {
  /** The type has these fields and no other. */
  only: string[]
}

/** A row of the built-in table. */
export interface DefaultRule {
  /** The names of the types, or patterns for them. */
  types: string[]
  /** `never` is for a type that is not even read. Without an action the fallback decides. */
  action?: Action | 'never'
  /** The field rules the types take. */
  kind?: Kind
  /** How to know the types when the site has renamed them. */
  shapes?: Shape[]
  /** Where the row comes from. */
  basis: string
  /** Set when no live site has confirmed the row. */
  unverified?: true
}

/** What a build learned of a type by reading it. */
export interface TypeReading {
  /** How many resources the build's own reader got. */
  read: number
  /** How many of them a visitor gets. */
  visible: number
  /** How many of them are unpublished and no visitor gets. */
  unpublished: number
  /** The attributes and relationships they have, from `fieldsOf`. */
  fields: ReadonlySet<string>
}

/** What decided the action of a type. */
export type DecidedBy = 'never' | 'config' | 'name' | 'fields' | 'fallback' | 'parts' | 'reading'

export interface TypeDecision {
  /** None when it takes a read of the type to know. `by` is then `reading`. It is `parts` for a type that stays for the parts of unpublished content alone. */
  action?: Action
  by: DecidedBy
  /** The pattern that matched, as the config or the table has it. */
  rule?: string
  /** The field rules the type takes, whoever decided the action. */
  kind?: Kind
}

/** A rule for a field, in its parts. */
export interface FieldRule { rule: string, type: string, field: string, property?: string, action: FieldAction }

/** The rules of one snapshot, checked. */
export interface Policy {
  types: Array<[string, Action]>
  fields: FieldRule[]
  users: { keep: UsersKept, named: number[], anonymise: boolean }
  files: { hashNames: boolean }
  unreferenced: PartsKept
  unreferencedRevisions: PartsKept
  /** Whether unpublished content is kept with the rules for who reads it, and the alternatives that the config adds to them. */
  unpublished: 'roles' | 'drop' | Record<string, ReadingRules>
  unpublishedWithNodeAccess: PartsKept
  defaults: readonly DefaultRule[]
}

const parseField = (rule: string, action: FieldAction): FieldRule | undefined => {
  const [type, field, property, ...more] = rule.split('.')
  if (!type || !field || property === '' || more.length) return undefined
  return { rule, type, field, action, ...(property ? { property } : {}) }
}

/** Whether a rule is for a type that is never read: by its name, or by a pattern for its entity type alone. */
const isForNever = (pattern: string, defaults: readonly DefaultRule[]): boolean => defaults.filter(({ action }) => action === 'never').flatMap(({ types }) => types)
  .some((never) => matches(never, pattern) || (pattern.includes('*') && entityOf(pattern) === entityOf(never)))

/**
 * Checks the rules of a config and joins them to the built-in table.
 *
 * @param rules - What the config has under `sanitize`.
 * @param defaults - The built-in table.
 * @throws {ConfigError} When a rule has an unknown action, is not in the form of one or is to keep a type that is never read.
 */
export const createPolicy = (rules: SanitizeRules, defaults: readonly DefaultRule[]): Policy => {
  const problems: string[] = []
  const check = (key: string, action: string, known: readonly string[]): void => {
    if (!known.includes(action)) problems.push(`\`${key}\` must be ${known.map((name) => `"${name}"`).join(' or ')}.`)
  }
  const refuseNever = (key: string, pattern: string): void => {
    if (isForNever(pattern, defaults)) problems.push(`\`${key}\` is for a type that is never read, as it holds secrets or differs on each install. No rule turns it on.`)
  }
  const types = Object.entries(rules.types ?? {})
  for (const [rule, action] of types) {
    check(`sanitize.types.${rule}`, action, ACTIONS)
    if (action !== 'drop') refuseNever(`sanitize.types.${rule}`, rule)
  }
  const fields = Object.entries(rules.fields ?? {}).flatMap(([rule, action]) => {
    check(`sanitize.fields.${rule}`, action, FIELD_ACTIONS)
    const parsed = parseField(rule, action)
    if (parsed && action === 'keep') refuseNever(`sanitize.fields.${rule}`, parsed.type)
    if (!parsed) problems.push(`\`sanitize.fields.${rule}\` must name a type and a field, as \`<type>.<field>\` or \`<type>.<field>.<property>\`.`)
    return parsed ?? []
  })
  const { unreferenced = 'keep', unreferencedRevisions = 'keep', unpublishedWithNodeAccess = 'drop' } = rules
  const unpublished = readSetting(rules.unpublished ?? 'drop', problems)
  if (problems.length) throw new ConfigError(problems.join('\n'))
  return { types, fields, users: { keep: 'referenced', named: [], anonymise: true, ...rules.users }, files: { hashNames: true, ...rules.files }, unreferenced, unreferencedRevisions, unpublished, unpublishedWithNodeAccess, defaults }
}

/**
 * The names of every field of a type, for telling what it is. They are put in the form the table uses.
 *
 * @param resources - The resources read of one type.
 */
export const fieldsOf = (resources: Iterable<Resource>): Set<string> => {
  const names = new Set<string>()
  for (const { attributes, relationships } of resources) {
    for (const name of [...Object.keys(attributes ?? {}), ...Object.keys(relationships ?? {})]) names.add(plainName(name))
  }
  return names
}

const fits = (shape: Shape, fields: ReadonlySet<string>): boolean =>
  'only' in shape ? fields.size === shape.only.length && shape.only.every((name) => fields.has(name)) : shape.all.every((name) => fields.has(name))

interface Recognised { row: DefaultRule, by: 'name' | 'fields', rule: string }

/** The row for a type: by its name, or by its fields when no row has the name. */
const recognise = (type: string, defaults: readonly DefaultRule[], fields?: ReadonlySet<string>): Recognised | undefined => {
  for (const row of defaults) {
    const rule = row.types.find((pattern) => matches(pattern, type))
    if (rule) return { row, by: 'name', rule }
  }
  const row = fields && defaults.find(({ shapes }) => shapes?.some((shape) => fits(shape, fields)))
  return row && { row, by: 'fields', rule: row.types[0]! }
}

/** The rule to use of those that match: the exact one, then the longest pattern, then the one that keeps the least. */
export const closest = <T>(rules: T[], pattern: (rule: T) => string, keeps: (rule: T) => number): T | undefined => {
  const rank = (rule: T): [number, number, number] => [pattern(rule).includes('*') ? 1 : 0, -pattern(rule).length, keeps(rule)]
  return rules.map((rule) => ({ rule, rank: rank(rule) })).sort((a, b) => a.rank[0] - b.rank[0] || a.rank[1] - b.rank[1] || a.rank[2] - b.rank[2])[0]?.rule
}

/**
 * Decides what happens to a type.
 *
 * @param policy - The rules.
 * @param type - The type, as the site names it.
 * @param reading - What reading it told. Without it only the name is used, as in a plan.
 */
export const decideType = (policy: Policy, type: string, reading?: TypeReading): TypeDecision => {
  const known = recognise(type, policy.defaults, reading?.fields)
  const kind = known?.row.kind ? { kind: known.row.kind } : {}
  // No rule of a config turns one of these on.
  if (known?.row.action === 'never') return { action: 'drop', by: 'never', rule: known.rule }
  const rule = closest(policy.types.filter(([pattern]) => matches(pattern, type)), ([pattern]) => pattern, ([, action]) => ACTIONS.indexOf(action))
  if (rule) return { action: rule[1], by: 'config', rule: rule[0], ...kind }
  if (known?.row.action) return { action: known.row.action, by: known.by, rule: known.rule, ...kind }
  if (!reading) return { by: 'reading', ...kind }
  // Drupal answers a visitor with an empty list and not with a refusal, so the counts are what tells. A type of drafts
  // alone is not one the site hides.
  const { read, visible, unpublished } = reading
  return { action: read > 0 && visible === 0 && unpublished < read ? 'drop' : 'permitted', by: 'fallback', ...kind }
}

/**
 * Finds the rule a config has for a field, or for one property of it.
 *
 * @param policy - The rules.
 * @param type - The type, as the site names it.
 * @param field - The field, as the site names it.
 * @param property - The property. Without it only the rules for whole fields are used.
 * @returns The rule as the config has it, and its action.
 */
export const configFieldRule = (policy: Policy, type: string, field: string, property?: string): { rule: string, action: FieldAction } | undefined =>
  closest(
    policy.fields.filter((rule) => matches(rule.type, type) && matches(rule.field, field) && (property === undefined ? rule.property === undefined : rule.property !== undefined && matches(rule.property, property))),
    ({ rule }) => rule,
    ({ action }) => FIELD_ACTIONS.indexOf(action),
  )
