// Who reads an unpublished resource: the rules Drupal goes by, as data, and what becomes of one that no rule covers. The
// table is held against the answers of a real Drupal in test/unpublished-probe, so change it only with a new probe. It
// reads names, and of a resource its `status` alone.
import type { Resource } from 'decoupled-drupal-mock'
import type { Policy } from './policy.ts'

/** One way to read a resource: the account holds each permission, and is its author where `own` is set. */
export interface Alternative { permissions: string[], own?: true }

/** Who reads the unpublished resources of a type. Meeting one alternative of a rule is enough. */
export interface ReadingRules {
  /** Who reads one directly: by its id, in an include, or in a list that Drupal cuts into pages first. */
  read: Alternative[]
  /** Who still finds it in a list that is filtered, or sorted by anything but its id. */
  listed: Alternative[]
}

/** A row of the table. */
interface Row extends Alternative {
  /** Set when it also holds for a list that is filtered or sorted. */
  listed?: true
  /** Set when it takes Content Moderation. */
  moderated?: true
}

/** The permission that Content Moderation adds. */
export const ANY_UNPUBLISHED = 'view any unpublished content'

/** The rules of some releases of Drupal. */
export interface RuleTable {
  /** The first release of core it is used for. */
  since: string
  /** The release whose answers it was taken from. */
  probed: string
  rows: Record<string, Row[]>
}

/** The tables, the oldest first. One was probed, so it is used for every release. */
export const RULE_TABLES: readonly RuleTable[] = [{
  since: '0',
  probed: '11.5.1',
  rows: {
    node: [
      { permissions: ['bypass node access'], listed: true },
      { permissions: ['access content', ANY_UNPUBLISHED], moderated: true },
      { permissions: ['access content', 'view own unpublished content'], own: true, listed: true },
    ],
    media: [
      { permissions: ['administer media'], listed: true },
      { permissions: [ANY_UNPUBLISHED], moderated: true },
      { permissions: ['view own unpublished media'], own: true },
    ],
    block_content: [
      { permissions: ['administer block content'], listed: true },
      { permissions: ['access block library'], listed: true },
      { permissions: ['view unpublished block content'] },
      { permissions: [ANY_UNPUBLISHED], moderated: true },
    ],
    taxonomy_term: [
      { permissions: ['administer taxonomy'], listed: true },
      { permissions: [ANY_UNPUBLISHED], moderated: true },
    ],
  },
}]

/**
 * What the name of a permission has when it may be about reading what is unpublished. Core names its own for revisions so,
 * and other modules name theirs as they like. A match is a guess, so it is only ever named to the operator.
 */
const ABOUT_DRAFTS = /unpublished|view latest version|\bview\b.*\b(?:revisions?|block content history)\b|\b(?:view|read|see|access|preview)\b.*\bdrafts?\b/i

/** Whether a permission may be about reading what is unpublished, by its name. */
export const soundsUnpublished = (permission: string): boolean => ABOUT_DRAFTS.test(permission)

/** The entity types with reading rules. */
export const GOVERNED: readonly string[] = Object.keys(RULE_TABLES[0]!.rows)

/** The projects that add access rules for nodes of their own, which no snapshot can hold. Each was checked in its source. */
export const NODE_ACCESS_PROJECTS: readonly string[] = [
  'content_access', 'domain', 'forum_access', 'group', 'node_view_permissions', 'nodeaccess', 'permissions_by_term', 'private_content', 'tac_lite', 'unpublished_node_permissions',
  'view_unpublished',
]

/** The entity type of a resource type, as JSON:API names it. One that the site has renamed has none that a rule is for. */
export const entityOf = (type: string): string => type.split('--')[0]!

/** Whether a type has reading rules. */
export const isGoverned = (type: string): boolean => GOVERNED.includes(entityOf(type))

/** Entity types whose `status` does not say that they are published: an account can be blocked, and a file temporary. */
const OTHER_STATUS = new Set(['user', 'file'])

/** Whether the `status` of a type's resources can say that they are published. That of configuration cannot either. */
export const canBeUnpublished = (type: string): boolean => !OTHER_STATUS.has(entityOf(type))

/**
 * Whether a copy of a resource says that it is unpublished. This is the one place that reads it, for a type that
 * `canBeUnpublished`. JSON:API gives a boolean.
 */
export const isUnpublished = ({ attributes }: Resource): boolean => attributes?.status === false

const numbersOf = (version: string): number[] => version.split('.').map((part) => Number.parseInt(part, 10) || 0)

/** Whether a release of core is one or a later one. */
const isFrom = (version: string, since: string): boolean => {
  const [given, first] = [numbersOf(version), numbersOf(since)]
  const at = first.findIndex((number, index) => number !== (given[index] ?? 0))
  return at < 0 || (given[at] ?? 0) > first[at]!
}

/**
 * The table for a release of core.
 *
 * @param core - The version.
 * @param tables - The tables, the oldest first.
 */
export const tableFor = (core: string, tables: readonly RuleTable[] = RULE_TABLES): RuleTable => tables.findLast(({ since }) => isFrom(core, since)) ?? tables[0]!

/** What the rules of a site depend on. */
export interface Moderation {
  core: string
  /** Whether the site has Content Moderation. */
  moderated: boolean
}

/**
 * The rules for an entity type, or nothing for one that has none.
 *
 * @param entity - The entity type.
 * @param site - What the site has.
 * @param added - The alternatives of the config. They come after the built-in ones.
 */
export const rulesFor = (entity: string, { core, moderated }: Moderation, added: Partial<Record<string, ReadingRules>> = {}): ReadingRules | undefined => {
  const rows = tableFor(core).rows[entity]?.filter((row) => moderated || !row.moderated)
  if (!rows) return undefined
  const plain = ({ permissions, own }: Row): Alternative => ({ permissions: [...permissions], ...(own ? { own } : {}) })
  return {
    read: [...rows.map(plain), ...added[entity]?.read ?? []],
    listed: [...rows.filter(({ listed }) => listed).map(plain), ...added[entity]?.listed ?? []],
  }
}

/** The permissions that some rules go by. */
export const permissionsIn = ({ read, listed }: ReadingRules): string[] => [...read, ...listed].flatMap(({ permissions }) => permissions)

/** The projects of a module list that decide who reads a node. */
export const nodeAccessIn = (modules: Record<string, string>): string[] => NODE_ACCESS_PROJECTS.filter((name) => Object.hasOwn(modules, name))

/** Why an unpublished resource of a type that is `permitted` is left out. */
export type DraftReason = 'drafts' | 'uncovered' | 'nodeAccess'

/**
 * Decides on the unpublished resources of a type that is `permitted`.
 *
 * @param policy - The rules.
 * @param type - The type.
 * @param nodeAccess - The projects on the site that decide who reads a node.
 * @returns Why they are left out, or nothing when they stay.
 */
export const draftReason = ({ unpublished, unpublishedWithNodeAccess }: Pick<Policy, 'unpublished' | 'unpublishedWithNodeAccess'>, type: string, nodeAccess: readonly string[]): DraftReason | undefined => {
  if (unpublished === 'drop') return 'drafts'
  if (!isGoverned(type)) return 'uncovered'
  return entityOf(type) === 'node' && nodeAccess.length && unpublishedWithNodeAccess === 'drop' ? 'nodeAccess' : undefined
}

/** What a config can have for `sanitize.unpublished`. */
export type UnpublishedSetting = 'roles' | 'drop' | Record<string, Partial<ReadingRules>>

/**
 * Checks the setting, and fills in the lists that it leaves out.
 *
 * @param given - The setting, once the schema has checked its form.
 * @param problems - Takes a line for each mistake.
 */
export const readSetting = (given: UnpublishedSetting, problems: string[]): Policy['unpublished'] => {
  if (typeof given === 'string') return given
  const entries = Object.entries(given)
  for (const [entity, rules] of entries) {
    const key = `sanitize.unpublished.${entity}`
    if (!GOVERNED.includes(entity)) problems.push(`\`${key}\` is for an entity type without reading rules. They cover \`node\`, \`media\`, \`block_content\` and \`taxonomy_term\`. Set its type to \`keep\` in \`sanitize.types\` to keep what is unpublished without a rule.`)
    // One without a permission would let everybody read, or every author.
    for (const name of ['read', 'listed'] as const) for (const [index, { permissions }] of (rules[name] ?? []).entries()) if (!permissions.length || permissions.some((permission) => !permission.trim())) problems.push(`\`${key}.${name}[${index}]\` must name a permission, and none that is empty.`)
  }
  return entries.length ? Object.fromEntries(entries.map(([entity, { read = [], listed = [] }]) => [entity, { read, listed }])) : 'roles'
}

const sortedText = (alternatives: Alternative[]): string[] => alternatives.map(({ permissions, own }) => JSON.stringify([[...permissions].sort(), !!own])).sort()

/** The setting in a form that the order of its keys, its alternatives and their permissions does not change. */
export const settledSetting = (setting: Policy['unpublished']): unknown => typeof setting === 'string'
  ? setting
  : Object.entries(setting).sort(([a], [b]) => a < b ? -1 : 1).map(([entity, { read, listed }]) => [entity, sortedText(read), sortedText(listed)])
