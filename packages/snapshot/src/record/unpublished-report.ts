/** Gathers what the report says of unpublished content, once a recording is sanitized. It gives names and counts. */

import type { Drops } from '../sanitize/drops.ts'
import type { Policy } from '../sanitize/policy.ts'
import { entityOf, GOVERNED, isGoverned, nodeAccessIn, permissionsIn, rulesFor, soundsUnpublished, tableFor } from '../sanitize/unpublished.ts'
import type { ReadingRules } from '../sanitize/unpublished.ts'
import type { UnpublishedReport } from '../sanitize/unpublished-report.ts'
import type { RecordContext } from './context.ts'
import { unpublishedCopies } from './unpublished.ts'
import type { GovernedAccess } from './unpublished.ts'

/** The roles that no account is given, as Drupal has them for everybody. */
const EVERYBODY = new Set(['anonymous', 'authenticated'])

/** The roles of the site that no kept account has. */
export const rolesWithoutAccount = ({ languages }: RecordContext, accounts: ReadonlyMap<string, string[]>): string[] => {
  const roles = Object.values(languages).flatMap(({ resources }) => Object.entries(resources)).filter(([type]) => entityOf(type) === 'user_role').flatMap(([, list]) => list)
  const names = new Set(roles.map(({ attributes }) => attributes?.drupal_internal__id).filter((name) => typeof name === 'string'))
  return [...names].filter((name) => !EVERYBODY.has(name) && !accounts.has(name)).sort()
}

/** The types that lost what is unpublished as no rule covers them, and not by a setting of the config. */
const uncoveredOf = ({ policy, drops: { counts, decisions } }: ReturnType<NonNullable<RecordContext['sanitizer']>['decided']>, settingOf: (type: string) => string): UnpublishedReport['uncovered'] => policy.unpublished === 'drop'
  ? []
  : [...counts].filter(([type]) => !isGoverned(type) && decisions.get(type)!.by !== 'config' && decisions.get(type)!.action !== 'drop')
      .map(([type, { uncovered, drafts }]) => ({ type, left: uncovered + drafts, keepWith: settingOf(type) })).filter(({ left }) => left).sort((a, b) => a.type < b.type ? -1 : 1)

/** The types that were left out whole with what is unpublished in them, and not by a setting of the config. */
const leftWholeOf = ({ policy, drops: { counts, decisions } }: ReturnType<NonNullable<RecordContext['sanitizer']>['decided']>): UnpublishedReport['leftWhole'] => policy.unpublished === 'drop'
  ? []
  : [...counts].filter(([type, { unpublished }]) => unpublished && decisions.get(type)!.action === 'drop' && decisions.get(type)!.by === 'fallback')
      .map(([type, { read, unpublished }]) => ({ type, read, unpublished })).sort((a, b) => a.type < b.type ? -1 : 1)

/** The roles that hold each permission, by all the roles that were read, and nothing when none was. */
const heldPermissions = ({ languages }: RecordContext): Map<string, Set<string>> | undefined => {
  const roles = Object.values(languages).flatMap(({ listed }) => Object.entries(listed)).filter(([type]) => entityOf(type) === 'user_role').flatMap(([, list]) => list)
  if (!roles.length) return undefined
  const held = new Map<string, Set<string>>()
  for (const { id, attributes } of roles) for (const permission of [attributes?.permissions ?? []].flat().map(String)) held.set(permission, (held.get(permission) ?? new Set()).add(String(attributes!.drupal_internal__id ?? id)))
  return held
}

/** Holds the permissions of the site's roles against the rules in the snapshot, and against every rule that there is. */
const permissionsOf = (context: RecordContext, { unpublished }: Pick<Policy, 'unpublished'>, written: ReadingRules[]): UnpublishedReport['permissions'] => {
  const held = heldPermissions(context)
  if (!held || !written.length) return { checked: !!held, understood: [], unknown: [] }
  const used = new Set(written.flatMap(permissionsIn))
  const added = typeof unpublished === 'string' ? {} : unpublished
  const known = new Set(GOVERNED.flatMap((entity) => permissionsIn(rulesFor(entity, { core: context.options.drupal.core, moderated: true }, added)!)))
  const names = [...held.keys()].sort()
  return {
    checked: true,
    understood: names.filter((name) => used.has(name)),
    unknown: names.filter((name) => !known.has(name) && soundsUnpublished(name)).map((permission) => ({ permission, roles: [...held.get(permission)!].sort() })),
  }
}

/** The parts that stay with unpublished content, by type. One can still have been left out as nothing refers to its revision. */
const draftPartsOf = ({ draftParts, hidden }: Drops): UnpublishedReport['parts'] => {
  const types = [...draftParts].filter((key) => !hidden.has(key)).map((key) => key.slice(0, key.indexOf(':')))
  return [...new Set(types)].sort().map((type) => ({ type, count: types.filter((one) => one === type).length }))
}

/**
 * What the report has of unpublished content.
 *
 * @param context - The recording, once it is sanitized.
 * @param decided - What its sanitizer decided.
 * @param accounts - The kept accounts by role.
 * @param settingOf - Gives the setting that keeps a type.
 */
export const unpublishedReportOf = (context: RecordContext, decided: ReturnType<NonNullable<RecordContext['sanitizer']>['decided']>, accounts: ReadonlyMap<string, string[]>, settingOf: (type: string) => string): UnpublishedReport => {
  const { options: { drupal: { core, modules }, modulesUnknown }, languages } = context
  const { policy, drops, moderation } = decided
  const { unpublished, unpublishedWithNodeAccess } = policy
  const rulesOf = (type: string): GovernedAccess['unpublished'] => Object.values(languages).map(({ access }) => (access[type] as GovernedAccess | undefined)?.unpublished).find(Boolean)
  const types = [...unpublishedCopies(context)].map(([type, copies]) => ({
    type,
    resources: new Set([...copies.values()].flatMap((ids) => [...ids])).size,
    copies: Object.fromEntries([...copies].sort(([a], [b]) => a < b ? -1 : 1).map(([langcode, ids]) => [langcode, ids.size])),
    rules: !!rulesOf(type),
  }))
  return {
    setting: unpublished === 'drop' ? 'drop' : 'roles',
    administrator: context.hasToken,
    added: typeof unpublished === 'string' ? [] : Object.keys(unpublished).sort(),
    moderation,
    core,
    probed: tableFor(core).probed,
    types,
    parts: draftPartsOf(drops),
    uncovered: uncoveredOf(decided, settingOf),
    leftWhole: leftWholeOf(decided),
    nodeAccess: { modules: nodeAccessIn(modules), checked: !modulesUnknown, setting: unpublishedWithNodeAccess, left: [...drops.counts.values()].reduce((sum, { nodeAccess }) => sum + nodeAccess, 0) },
    permissions: permissionsOf(context, policy, types.flatMap(({ type }) => rulesOf(type) ?? [])),
    noAuthor: !accounts.size && types.some(({ type }) => rulesOf(type)?.read.some(({ own }) => own)),
  }
}
