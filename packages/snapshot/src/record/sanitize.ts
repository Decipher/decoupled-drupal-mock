/**
 * Decides what a recording leaves out, once every type is read, so that no route is asked for on its account. Then it has
 * the whole recording cleaned at one point, once everything is read and before a file is written. It logs types and
 * counts, and never a value.
 */

import type { Resource, ResourceIdentifier } from 'decoupled-drupal-mock'
import { mentionedAccounts } from '../sanitize/accounts.ts'
import { looksConfig } from '../sanitize/document.ts'
import { addDrops, findDrops, noDrops } from '../sanitize/drops.ts'
import type { Drops, SiteFacts } from '../sanitize/drops.ts'
import { idOf } from '../sanitize/keys.ts'
import { decideType } from '../sanitize/policy.ts'
import type { Policy, TypeDecision } from '../sanitize/policy.ts'
import { linesOf as cleaningLines } from '../sanitize/findings.ts'
import type { RequestsLeft } from '../sanitize/findings.ts'
import type { Reason } from '../sanitize/requests.ts'
import { nodeAccessIn } from '../sanitize/unpublished.ts'
import { childTypes, leaveOutParts } from '../sanitize/unreferenced.ts'
import { cleanSnapshot } from './clean.ts'
import type { CleanRules } from './clean.ts'
import type { LanguageReading, RecordContext } from './context.ts'
import { configOf } from './hidden-fields.ts'
import { unusedLimits } from './limits.ts'
import { resourceAt } from './omissions.ts'
import { readUsers } from './users.ts'
import type { AccountsKept } from './users.ts'
import { signsOfModeration, writeRules } from './unpublished.ts'

export interface Sanitizer {
  /** Whether a type is dropped whole. By its name alone that is known before it is read, and it is then not asked for. */
  leavesOut: (type: string) => boolean
  /** Whether it takes a read of a type to know if it is dropped, and that is not known yet. */
  isUndecided: (type: string) => boolean
  /** Whether a type holds accounts to be read once every other type is. */
  readsLater: (type: string) => boolean
  /** Whether the paths of a type's resources are not asked for, as they can have the names that are replaced. */
  hidesPath: (type: string) => boolean
  /**
   * Decides what is dropped, once every type but the accounts is read, and reads the accounts that are kept. What is
   * dropped is taken out of what the routes and files are found by.
   */
  judge: (context: RecordContext) => Promise<void>
  /** Counts a recorded request that is left out as it is read. */
  leaveOutRequest: (reason: Reason) => void
  /** The rules, what they left out, and what showed that the site has Content Moderation. */
  decided: () => { policy: Policy, drops: Drops, moderation: string[] }
  /** Takes out what is dropped and replaces the values the rules name, in everything the snapshot holds. It gives what it did, and the ids of the files that are not to be fetched. */
  finish: (context: RecordContext) => ReturnType<typeof cleanSnapshot>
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
    `Resources left out of the types that stay, as a visitor does not read them or as they are private files: ${hidden.size}`,
    ...byType.map(([type, count]) => `  ${type}: ${count}`),
  ]
}

/**
 * Whether what Drupal names as omitted is left out. One that nobody read goes by its type, as nothing else is known of it.
 * So does one of a type whose lists did not name it. A link that leads to no type of the site says less still.
 */
const namesDropped = (context: RecordContext, isDropped: (target: ResourceIdentifier) => boolean, keepsAll: (type: string) => boolean): (href: string) => boolean => {
  const at = resourceAt(context)
  const read = new Set(resourcesOf(Object.values(context.languages)).map(idOf))
  return (href) => {
    const target = at(href)
    return !target || isDropped(target) || !(keepsAll(target.type) || read.has(idOf(target)))
  }
}

/** Every resource that is kept so far, in each language. */
const resourcesOf = (readings: LanguageReading[]): Resource[] => readings.flatMap(({ resources }) => Object.values(resources).flat())

/** Takes the dropped resources out of a language's reading, as the routes and the files are found by what is in it. */
const prune = ({ resources }: LanguageReading, isDropped: (target: ResourceIdentifier) => boolean): void => {
  for (const [type, list] of Object.entries(resources)) {
    const kept = list.filter((resource) => !isDropped(resource))
    if (kept.length) resources[type] = kept
    else delete resources[type]
  }
}

/** Takes what is dropped out of the readings, and then the accounts that nothing is left to refer to. */
const settleAccounts = (readings: LanguageReading[], isDropped: (target: ResourceIdentifier) => boolean, users: AccountsKept | undefined, isAccount: (type: string) => boolean): void => {
  for (const reading of readings) prune(reading, isDropped)
  if (!users) return
  users.kept = new Set([...users.named, ...mentionedAccounts(resourcesOf(readings), isAccount).keys()])
  for (const reading of readings) prune(reading, isDropped)
}

/** Cleans a recording and logs what that did. */
const cleanAndLog = (context: RecordContext, rules: CleanRules): ReturnType<typeof cleanSnapshot> => {
  const cleaned = cleanSnapshot(context, rules)
  cleaned.findings.unusedRules.push(...unusedLimits(context))
  for (const line of cleaningLines(cleaned.findings)) context.log(cleaned.findings.mask(line))
  return cleaned
}

/**
 * Makes the sanitizer of one recording.
 *
 * @param policy - The rules.
 */
export const createSanitizer = (policy: Policy): Sanitizer => {
  let drops = noDrops()
  const decisionOf = (type: string): TypeDecision => drops.decisions.get(type) ?? decideType(policy, type)
  const leavesOut: Sanitizer['leavesOut'] = (type) => decisionOf(type).action === 'drop'
  const left: RequestsLeft = { dropped: 0, replaced: 0, named: 0, skipped: 0, limited: 0 }
  /** The accounts that are kept. None until that is known, and where all of them are. */
  let users: AccountsKept | undefined
  let moderation: string[] = []
  const isAccount = (type: string): boolean => decisionOf(type).kind === 'user'
  const isDropped = (target: ResourceIdentifier): boolean =>
    !NO_ENTITY.has(target.id) && (leavesOut(target.type) || drops.hidden.has(idOf(target)) || (users !== undefined && isAccount(target.type) && !users.kept.has(target.id)))
  const readsLater: Sanitizer['readsLater'] = (type) => policy.users.keep !== 'all' && isAccount(type) && !leavesOut(type)

  const judge: Sanitizer['judge'] = async (context) => {
    const { languages, options, skips, log } = context
    const readings = Object.values(languages)
    // By all that was read, as what a part belongs to can be left out.
    const children = childTypes(resourcesOf(readings))
    const facts: SiteFacts = { isConfig: (type) => configOf(context, type) ?? readings.some(({ resources }) => resources[type]?.some(looksConfig)), nodeAccess: nodeAccessIn(options.drupal.modules), children }
    moderation = signsOfModeration(context)
    drops = findDrops(policy, readings, facts)
    // The ones that were not read, as their names were enough.
    for (const type of readings.flatMap(({ links }) => Object.keys(links))) if (leavesOut(type)) drops.decisions.set(type, decisionOf(type))
    skips.leaveOut([...drops.decisions.keys()].filter(leavesOut))
    for (const line of linesOf(drops, readings)) log(line)
    // With what is dropped, as a page can thank the author of a draft. Names that stay need no search.
    const mentioned = new Set(policy.users.anonymise ? mentionedAccounts(resourcesOf(readings), isAccount).keys() : [])
    for (const reading of readings) prune(reading, isDropped)
    if (policy.users.keep !== 'all') {
      // One that the site has renamed was read as a type like any other, as only its fields tell what it is.
      const types = [...new Set(readings.flatMap(({ links }) => Object.keys(links)))].filter((type) => readsLater(type) && !drops.decisions.has(type) && !options.skipTypes?.includes(type))
      users = await readUsers(context, { types, isAccount, referenced: policy.users.keep === 'referenced', named: policy.users.named, mentioned })
      addDrops(drops, findDrops(policy, readings, facts, new Set(types)))
      for (const reading of readings) prune(reading, isDropped)
    }
    for (const type of childTypes(resourcesOf(readings))) children.add(type)
    const settle = (): void => { settleAccounts(readings, isDropped, policy.users.keep === 'referenced' ? users : undefined, isAccount) }
    leaveOutParts({ policy, drops, children, kept: () => resourcesOf(readings), isWhole: (type) => decisionOf(type).action === 'keep', settle, log })
    writeRules(context, policy, moderation.length > 0)
  }

  return {
    leavesOut,
    isUndecided: (type) => !decisionOf(type).action,
    readsLater,
    hidesPath: (type) => policy.users.anonymise && isAccount(type),
    judge,
    leaveOutRequest: (reason) => { left[reason]++ },
    decided: () => ({ policy, drops, moderation }),
    finish: (context) => cleanAndLog(context, {
      policy,
      decisions: drops.decisions,
      isDropped,
      isNameDropped: namesDropped(context, isDropped, (type) => decisionOf(type).action === 'keep'),
      loses: (type) => (users !== undefined && isAccount(type)) || [...drops.hidden].some((id) => id.startsWith(`${type}:`)),
      leftOut: users?.leftOut ?? [],
      left,
      // A type that only an answer holds was not asked about.
      isConfig: (resource) => configOf(context, resource.type) ?? looksConfig(resource),
    }),
  }
}
