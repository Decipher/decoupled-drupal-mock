/**
 * Gathers the contents report of a finished recording and hands it to the snapshot, which writes it beside the dump. It
 * reads what the parts of the recording counted. It must not put a value of the site in the report, and takes the
 * originals out of its text once more before it is written.
 */

import type { Access } from 'decoupled-drupal-mock'
import { unreadPhantoms } from '../phantom.ts'
import type { Drops } from '../sanitize/drops.ts'
import type { FieldChoice } from '../sanitize/field-rules.ts'
import { totalOf } from '../sanitize/findings.ts'
import type { Findings } from '../sanitize/findings.ts'
import { idOf } from '../sanitize/keys.ts'
import { matches } from '../sanitize/names.ts'
import { decideType } from '../sanitize/policy.ts'
import type { Policy, TypeDecision } from '../sanitize/policy.ts'
import { markdownOf } from '../sanitize/report.ts'
import type { Report, TypeReport } from '../sanitize/report.ts'
import { OUTCOMES } from '../sanitize/sweep.ts'
import { routeFamily } from '../sanitize/sweep-body.ts'
import { unpublishedWarnings } from '../sanitize/unpublished-report.ts'
import type { UnpublishedReport } from '../sanitize/unpublished-report.ts'
import { version } from '../version.ts'
import { fieldNames } from './access.ts'
import type { LanguageReading, RecordContext } from './context.ts'
import { accessWithGaps, keptGaps } from './gaps.ts'
import { limitReports } from './limits.ts'
import { NOTHING_ADDED, readMore } from './reader.ts'
import { whySkipped } from './skip-types.ts'
import { rolesWithoutAccount, unpublishedReportOf } from './unpublished-report.ts'

/** Why a type has its action. */
export const whyOf = ({ by, rule }: TypeDecision): string => {
  if (by === 'never') return 'it is never read'
  if (by === 'config') return `the config's rule ${rule}`
  if (by === 'name') return `the built-in rule ${rule}`
  if (by === 'fields') return `its fields fit the built-in rule ${rule}`
  if (by === 'parts') return 'unpublished content that is kept has parts of it'
  return by === 'reading' ? 'decided after reading' : 'no rule names it'
}

/** The setting that keeps a type. */
export const settingOf = (type: string): string => `"sanitize": { "types": { "${type}": "keep" } }`

/** What became of a type the index names and nothing was read of. */
const emptyType = (policy: Policy, skipTypes: string[], type: string): TypeReport => {
  if (skipTypes.some((pattern) => matches(pattern, type))) return { type, action: 'drop', why: whySkipped(type), kept: 0 }
  const decision = decideType(policy, type, { read: 0, visible: 0, unpublished: 0, fields: new Set() })
  return { type, action: decision.action!, why: whyOf(decision), read: 0, visible: 0, kept: 0 }
}

/** What became of each type of the site, and of each that only an answer had. */
export const typesOf = ({ languages, options }: RecordContext, policy: Policy, { decisions, counts }: Drops, { kept }: Findings): TypeReport[] => {
  const read = [...decisions].map(([type, decision]): TypeReport => {
    const count = counts.get(type)
    const action = decision.action!
    return {
      type,
      action,
      why: whyOf(decision),
      ...(count ? { read: count.read, visible: count.visible } : {}),
      kept: kept.get(type) ?? 0,
      ...(count && action !== 'drop' ? { left: { 'published and hidden from visitors': count.hidden, unpublished: count.drafts, ...(count.uncovered ? { 'unpublished, and no rule covers the type': count.uncovered } : {}), ...(count.nodeAccess ? { 'unpublished, beside a node access module': count.nodeAccess } : {}), ...(count.unread ? { 'named by Drupal and read by nobody': count.unread } : {}), ...(count.private ? { 'private files': count.private } : {}), ...(count.unreferenced ? { 'that nothing refers to': count.unreferenced } : {}), ...(count.revisions ? { 'at a revision that nothing refers to': count.revisions } : {}) }, unpublished: count.unpublished - count.drafts - count.uncovered - count.nodeAccess } : {}),
    }
  })
  const rest = new Set(Object.values(languages).flatMap(({ links }) => Object.keys(links)).filter((type) => !decisions.has(type)))
  return [...read, ...[...rest].map((type) => emptyType(policy, options.skipTypes ?? [], type))].sort((a, b) => a.type < b.type ? -1 : 1)
}

/** Whether a visitor reads a field of a type in a language. */
const visitorReads = ({ access, resources }: LanguageReading, type: string): ((field: string) => boolean) => {
  const { forbidden, visible, hidden = [] }: Access = access[type] ?? {}
  const seen = forbidden || visible?.length === 0 ? undefined : fieldNames(resources[type] ?? [])
  return (field) => !!seen?.has(field) && !hidden.includes(field)
}

/** The fields each type has that a visitor reads on no resource, in any language. */
const administratorOnly = (languages: RecordContext['languages'], kept: Findings['kept']): Report['administratorOnly'] => {
  const readings = Object.values(languages)
  return Object.fromEntries([...kept.keys()].sort().flatMap((type) => {
    const readers = readings.map((reading) => visitorReads(reading, type))
    const fields = [...new Set(readings.flatMap(({ access }) => access[type]?.hidden ?? []))].filter((field) => !readers.some((reads) => reads(field)))
    return fields.length ? [[type, fields.sort()]] : []
  }))
}

/** The links that kept resources lost as a visitor does not get them, by type. A resource counts once, in however many languages it is. */
const linksLeft = (languages: RecordContext['languages']): Report['administratorLinks'] => {
  const found = new Map<string, { ids: Set<string>, names: Set<string> }>()
  for (const { lostLinks, resources } of Object.values(languages)) {
    for (const [type, lost] of Object.entries(lostLinks)) {
      for (const { id } of resources[type] ?? []) {
        if (!lost[id]) continue
        const { ids, names } = found.get(type) ?? { ids: new Set(), names: new Set() }
        found.set(type, { ids: ids.add(id), names: new Set([...names, ...lost[id]]) })
      }
    }
  }
  return [...found].sort(([a], [b]) => a < b ? -1 : 1).map(([type, { ids, names }]) => ({ type, resources: ids.size, links: [...names].sort() }))
}

/** The requests by method and family. A path is not named, as a redirect can lead to one with a name in it. */
const requestsOf = ({ client, options }: RecordContext): Report['requests'] => {
  const families = new Map<string, Report['requests'][number]>()
  for (const { method, path, count } of client.ledger()) {
    const family = method === 'POST' ? 'the token' : path.includes('{file}') ? 'files' : routeFamily(path.split('?')[0]!, Object.values(options.languages))
    const entry = families.get(`${method} ${family}`) ?? { method, family, count: 0 }
    entry.count += count
    families.set(`${method} ${family}`, entry)
  }
  return [...families.values()]
}

/** The types the built-in table leaves out and a rule of the config keeps. */
const keptAgainstTable = (policy: Policy, { decisions }: Drops): string[] => [...decisions]
  .filter(([type, { action, by }]) => by === 'config' && action !== 'drop' && decideType({ ...policy, types: [] }, type).action === 'drop').map(([type]) => type)

/** Some counts by field, as a list in the order of their names. */
const fieldCounts = (counts: ReadonlyMap<string, number>): Report['outside'] => [...counts].map(([field, count]) => ({ field, count })).sort((a, b) => a.field < b.field ? -1 : 1)

/** How many fields look personal. One can do so by its name and by a value. */
const personalCount = (personal: Report['personal']): number => new Set(personal.map(({ field }) => field)).size

/** The parts of the report whose keys are names from the site. Any other key is a word of the report's own. */
const NAMED_BY_SITE = new Set<string>(['administratorOnly', 'accounts', ...OUTCOMES])

/** The parts of the report with a word of its own, which can be the name of an account too. */
const FIXED = new Set(['tool', 'date', 'access', 'profile', 'action', 'order', 'setting', 'look', 'method', 'family', 'mode'])

/** Takes the originals out of every name and text from the site, and leaves the counts alone. */
const masked = (value: unknown, mask: Findings['mask'], ofSite = false): unknown => {
  if (typeof value === 'string') return mask(value)
  if (Array.isArray(value)) return value.map((item) => masked(item, mask))
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined).map(([key, item]) => ofSite
    ? [mask(key), masked(item, mask)]
    : [key, FIXED.has(key) ? item : masked(item, mask, NAMED_BY_SITE.has(key))]))
}

/** The parts of content that stay and that nothing points at, by type. */
const partsOf = ({ parts: { unreferenced, revisions } }: Drops): Report['unreferenced'] => {
  const typesIn = (keys: Set<string>): string[] => [...keys].map((key) => key.slice(0, key.indexOf(':')))
  const [alone, other] = [typesIn(unreferenced), typesIn(revisions)]
  const count = (types: string[], type: string): number => types.filter((one) => one === type).length
  return [...new Set([...alone, ...other])].sort().map((type) => ({ type, unreferenced: count(alone, type), revisions: count(other, type) }))
}

/** A rule as the report names it. */
const ruleText = ({ by, rule }: Pick<FieldChoice, 'by' | 'rule'>): string => by === 'config' ? `the config's rule ${rule}` : rule

const warningsOf = (context: RecordContext, policy: Policy, drops: Drops, { personal, hasStorage, choices }: Findings, unpublished: UnpublishedReport): string[] => {
  const { unreferenced, revisions } = drops.parts
  const against = keptAgainstTable(policy, drops)
  const refused = [...choices].filter(([, { by }]) => by === 'config').map(([field]) => field).sort()
  return [
    ...(context.hasToken ? ['The site was read as an administrator. The snapshot has configuration and fields that a visitor does not get.'] : []),
    ...(context.hasToken && !readMore(context) ? [NOTHING_ADDED] : []),
    ...unpublishedWarnings(unpublished),
    ...(unreferenced.size || revisions.size ? [`Parts of content that nothing in the snapshot refers to: ${unreferenced.size}. Parts at another revision than the one that is referred to: ${revisions.size}. They can hold a text that was removed or is not published yet, and whoever has the files can read it. Set \`sanitize.unreferenced\` or \`sanitize.unreferencedRevisions\` to \`drop\` to leave them out.`] : []),
    ...(against.length ? [`The config keeps types that are left out by default, as they can hold private data: ${against.join(', ')}. Check that they may be shared.`] : []),
    ...(refused.length ? [`The config has a rule to replace these fields, and they keep their values as no made-up one is valid there: ${refused.join(', ')}. Set them to \`null\` to take the values out.`] : []),
    ...(personal.length ? [`Kept fields that look personal: ${personalCount(personal)}. Read their list below before you share the snapshot.`] : []),
    ...(hasStorage ? [] : ['The field storage was not read, so rules by the type of a field were not used. A telephone number in a field with another name was kept.']),
  ]
}

const lacksOf = ({ languages, options, broken = [], hasToken, omissions }: RecordContext, { hidden }: Drops, types: TypeReport[], unpublished: UnpublishedReport): string[] => {
  const readings = Object.values(languages)
  const phantoms = new Set(readings.flatMap(({ access }) => Object.entries(access).flatMap(([type, entry]) => [...unreadPhantoms(entry)].map((id) => idOf({ type, id })))).filter((id) => !hidden.has(id))).size
  const unread = types.filter(({ read, action }) => read === 0 && action !== 'drop').map(({ type }) => type)
  const failed = [...new Set(broken.map(({ langcode, href }) => Object.entries(languages[langcode]!.links).find(([, link]) => link?.href === href)![0]))]
  const unplaced = [...new Set(readings.flatMap(({ gaps }) => gaps.unplaced))]
  const notById = [...new Set(readings.flatMap((reading) => keptGaps(reading, accessWithGaps(reading)).filter(({ lacksById }) => lacksById).map(({ type }) => type)))]
  return [
    ...(readings.length > 1 && !options.negotiation ? ['The order the site detects its language in. The mock goes by the prefix of the URL.'] : []),
    ...(options.drupal.jsonapiDebug || omissions?.named() ? [] : ['The names of what JSON:API omits. No answer had one, so nothing tells whether the site has `jsonapi.debug` on.']),
    ...(phantoms ? [`The data of resources that JSON:API names and does not give: ${phantoms}. A collection only reports them as omitted.`] : []),
    ...(unplaced.length ? [`The places of resources that a visitor may not see in the lists of: ${unplaced.join(', ')}. The pages of the mock can differ from the site's there.`] : []),
    ...(notById.length ? [`The places of resources that a visitor may not see in the lists by id of: ${notById.join(', ')}. The pages of the mock can differ from the site's in that order.`] : []),
    ...(failed.length ? [`Types whose collection the site failed to answer: ${failed.join(', ')}`] : []),
    ...(options.hiddenFields ? [] : ['What Drupal answers a filter by a field that the reader cannot see.']),
    ...(unpublished.types.length ? ['A mock that goes by the rules for unpublished content. For now it shows an unpublished resource to any account that signs in.'] : []),
    ...(hasToken ? [] : ['Everything that a visitor cannot read, such as most configuration.', ...(unread.length ? [`Types that a visitor reads nothing of: ${unread.join(', ')}`] : [])]),
    'Accounts to sign in with a password. A test can sign one in with `tokenFor`.',
  ]
}

/** What the report takes that the recording does not know. */
export interface ReportSetup {
  /** What the command warned of before it read anything. */
  warnings: string[]
  /** When the report is made. */
  date: Date
}

/**
 * Gathers the report of a sanitized recording.
 *
 * @param context - The recording, once its files are fetched.
 * @param setup - What the command adds.
 * @returns The report, or nothing for a recording that is not sanitized.
 */
export const reportOf = (context: RecordContext, { warnings, date }: ReportSetup): Report | undefined => {
  const { findings, sanitizer, files = { mode: 'bundle', kept: 0, bytes: 0, placeholders: {}, left: {} } } = context
  if (!findings || !sanitizer) return undefined
  const decided = sanitizer.decided()
  const { policy, drops } = decided
  const unpublished = unpublishedReportOf(context, decided, findings.accounts, settingOf)
  const types = typesOf(context, policy, drops, findings)
  const report: Report = {
    tool: `decoupled-drupal-mock-snapshot ${version()}`,
    date: date.toISOString(),
    access: context.hasToken ? 'administrator' : 'visitor',
    profile: 'default',
    warnings: [...warnings, ...warningsOf(context, policy, drops, findings, unpublished)],
    requests: requestsOf(context),
    types,
    limits: limitReports(context),
    leftByDefault: types.filter(({ type, action }) => action === 'drop' && drops.decisions.get(type)?.by === 'fallback').map(({ type, read = 0 }) => ({ type, read, keepWith: settingOf(type) })),
    replaced: [...findings.replaced].sort(([a], [b]) => a < b ? -1 : 1).map(([field, { by, rule, own, repeated }]) => ({ field, rule: ruleText({ by, rule }), resources: own, answers: repeated })),
    choices: [...findings.choices].sort(([a], [b]) => a < b ? -1 : 1).map(([field, choice]) => ({ field, rule: ruleText(choice), count: choice.ids.size })),
    invalid: [...findings.replaced].filter(([, { invalid }]) => invalid).map(([field]) => field).sort(),
    unpublished,
    unreferenced: partsOf(drops),
    personal: findings.personal,
    keptByRule: fieldCounts(findings.keptByRule),
    administratorOnly: administratorOnly(context.languages, findings.kept),
    administratorLinks: linksLeft(context.languages),
    accounts: Object.fromEntries(findings.accounts),
    rolesWithoutAccount: rolesWithoutAccount(context, findings.accounts),
    sweep: findings.sweep,
    accountsSearched: findings.accountsSearched,
    recordings: { routesRewritten: findings.routes.rewritten, routesLeft: findings.routes.left, routesPastLimit: context.pastLimits.routes, referencesEmptied: findings.taken.reference, pagesReplaced: findings.pages, requestsLeft: findings.requests },
    files: { ...files, ...(findings.fileNames ? { renamed: findings.fileNames } : {}) },
    unusedRules: findings.unusedRules,
    outside: fieldCounts(findings.outside),
    lacks: lacksOf(context, drops, types, unpublished),
  }
  return masked(report, findings.mask) as Report
}

/** The lines a run ends with. */
export const summaryOf = ({ types, replaced, sweep, recordings, personal, unpublished: { permissions: { understood } } }: Report, folder: string): string[] => [
  `Kept: ${types.reduce((sum, { kept }) => sum + kept, 0)} resources of ${types.filter(({ kept }) => kept).length} types. Types left out: ${types.filter(({ action }) => action === 'drop').length}.`,
  `Values replaced: ${replaced.reduce((sum, { resources, answers }) => sum + resources + answers, 0)}, and ${totalOf(sweep.hits.replaced)} more in the rest of the snapshot. Recorded requests left out: ${totalOf(recordings.requestsLeft)}.`,
  ...(understood.length ? [`Permissions that roles hold and the rules for unpublished content go by: ${understood.map((name) => `\`${name}\``).join(', ')}.`] : []),
  `Fields that were kept and look personal: ${personalCount(personal)}. Read the report before you share the snapshot: ${folder}/report.md`,
]

/**
 * Hands the report to the snapshot.
 *
 * @param context - The recording, once its files are fetched.
 * @param setup - What the command adds.
 * @returns The lines a run ends with and what it warns of, or none for a recording that is not sanitized.
 */
export const keepReport = (context: RecordContext, setup: ReportSetup): { summary: string[], warnings: string[] } => {
  const report = reportOf(context, setup)
  if (!report) return { summary: [], warnings: [] }
  const { snapshot } = context
  snapshot.writeReport('report.md', markdownOf(report))
  snapshot.writeReport('report.json', `${JSON.stringify(report, null, 2)}\n`)
  return { summary: summaryOf(report, snapshot.reportOut), warnings: unpublishedWarnings(report.unpublished) }
}
