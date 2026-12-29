/**
 * Decides what a recording leaves out, once every type is read, so that no route is asked for on its account. Then it has
 * the whole recording cleaned at one point, once everything is read and before a file is written. It logs types and
 * counts, and never a value.
 */

import type { ResourceIdentifier } from 'decoupled-drupal-mock'
import { findDrops } from '../sanitize/drops.ts'
import type { Drops } from '../sanitize/drops.ts'
import { idOf } from '../sanitize/keys.ts'
import { decideType } from '../sanitize/policy.ts'
import type { Policy, TypeDecision } from '../sanitize/policy.ts'
import { cleanSnapshot } from './clean.ts'
import type { LanguageReading, RecordContext } from './context.ts'

export interface Sanitizer {
  /** Whether a type is dropped whole. By its name alone that is known before it is read, and it is then not asked for. */
  leavesOut: (type: string) => boolean
  /** Decides what is dropped, once every type is read, and takes it out of what the routes and files are found by. */
  judge: (context: RecordContext) => void
  /** Takes out what is dropped and replaces the values the rules name, in everything the snapshot holds. */
  finish: (context: RecordContext) => void
}

/** What a relationship has for a target that was deleted, and for one that is no entity, such as the root of a vocabulary. */
const NO_ENTITY = new Set(['missing', 'virtual'])

/** Why a type is left out, and what was read of it before that was known. */
const reasonOf = ({ by, rule }: TypeDecision, read: number): string => {
  if (by === 'never') return 'never read'
  if (by === 'config') return `the config's rule ${rule}`
  if (by === 'name') return `the built-in rule ${rule}`
  return `${by === 'fields' ? `its fields fit the built-in rule ${rule}` : 'a visitor reads none of it'}, and ${read} were read. A rule in \`sanitize.types\` can keep it`
}

/** The lines that name what is left out, with its counts. */
const linesOf = ({ decisions, hidden }: Drops, readings: LanguageReading[]): string[] => {
  const left = [...decisions].filter(([, { action }]) => action === 'drop')
  const readOf = (type: string): number => new Set(readings.flatMap(({ resources }) => (resources[type] ?? []).map(({ id }) => id))).size
  const byType = [...decisions.keys()].map((type): [string, number] => [type, [...hidden].filter((id) => id.startsWith(`${type}:`)).length]).filter(([, count]) => count)
  return [
    `Types left out: ${left.length}`,
    ...left.map(([type, decision]) => `  ${type}: ${reasonOf(decision, readOf(type))}`),
    `Resources left out of the types that stay, as a visitor does not read them: ${hidden.size}`,
    ...byType.map(([type, count]) => `  ${type}: ${count}`),
  ]
}

/** Takes the dropped resources out of a language's reading, as the routes and the files are found by what is in it. */
const prune = ({ resources }: LanguageReading, isDropped: (target: ResourceIdentifier) => boolean): void => {
  for (const [type, list] of Object.entries(resources)) {
    const kept = list.filter((resource) => !isDropped(resource))
    if (kept.length) resources[type] = kept
    else delete resources[type]
  }
}

/**
 * Makes the sanitizer of one recording.
 *
 * @param policy - The rules.
 */
export const createSanitizer = (policy: Policy): Sanitizer => {
  let drops: Drops = { decisions: new Map(), hidden: new Set() }
  const decisionOf = (type: string): TypeDecision => drops.decisions.get(type) ?? decideType(policy, type)
  const leavesOut: Sanitizer['leavesOut'] = (type) => decisionOf(type).action === 'drop'
  const isDropped = (target: ResourceIdentifier): boolean => !NO_ENTITY.has(target.id) && (leavesOut(target.type) || drops.hidden.has(idOf(target)))

  const judge: Sanitizer['judge'] = ({ languages, options, skips, log }) => {
    const readings = Object.values(languages)
    const { filters } = languages[options.defaultLanguage]!
    drops = findDrops(policy, readings, (type) => !!filters[type]?.config)
    // The ones that were not read, as their names were enough.
    for (const type of readings.flatMap(({ links }) => Object.keys(links))) if (leavesOut(type)) drops.decisions.set(type, decisionOf(type))
    skips.leaveOut([...drops.decisions.keys()].filter(leavesOut))
    for (const line of linesOf(drops, readings)) log(line)
    for (const reading of readings) prune(reading, isDropped)
  }

  return { leavesOut, judge, finish: (context) => { cleanSnapshot(context, { policy, decisions: drops.decisions, isDropped }) } }
}
