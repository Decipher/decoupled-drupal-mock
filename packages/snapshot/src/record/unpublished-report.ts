/** Gathers what the report says of unpublished content, once a recording is sanitized. It gives names and counts. */

import type { Drops } from '../sanitize/drops.ts'
import { entityOf, isGoverned, nodeAccessIn, tableFor } from '../sanitize/unpublished.ts'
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
  const { policy: { unpublished, unpublishedWithNodeAccess }, drops, moderation } = decided
  const rulesOf = (type: string): GovernedAccess['unpublished'] => Object.values(languages).map(({ access }) => (access[type] as GovernedAccess | undefined)?.unpublished).find(Boolean)
  const types = [...unpublishedCopies(context)].map(([type, copies]) => ({
    type,
    resources: new Set([...copies.values()].flatMap((ids) => [...ids])).size,
    copies: Object.fromEntries([...copies].sort(([a], [b]) => a < b ? -1 : 1).map(([langcode, ids]) => [langcode, ids.size])),
    rules: !!rulesOf(type),
  }))
  return {
    setting: unpublished === 'drop' ? 'drop' : 'roles',
    added: typeof unpublished === 'string' ? [] : Object.keys(unpublished).sort(),
    moderation,
    core,
    probed: tableFor(core).probed,
    types,
    parts: draftPartsOf(drops),
    uncovered: uncoveredOf(decided, settingOf),
    leftWhole: leftWholeOf(decided),
    nodeAccess: { modules: nodeAccessIn(modules), checked: !modulesUnknown, setting: unpublishedWithNodeAccess, left: [...drops.counts.values()].reduce((sum, { nodeAccess }) => sum + nodeAccess, 0) },
    noAuthor: !accounts.size && types.some(({ type }) => rulesOf(type)?.read.some(({ own }) => own)),
  }
}
