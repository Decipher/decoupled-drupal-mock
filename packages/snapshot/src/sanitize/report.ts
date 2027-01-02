// The contents report of a snapshot: what it holds and how it is written as Markdown. It has names and counts, and no
// value of the site. It does not find anything out itself, which is the work of record/report.ts.
import { AI_USE_LINE, SANITIZATION } from '../ai-use.ts'
import { hitsOf, nameLines, OUTCOME_WORDS, reasonsOf, soughtLine, totalOf } from './findings.ts'
import type { RequestsLeft } from './findings.ts'
import { LOOKS } from './personal.ts'
import type { PersonalField } from './personal.ts'
import type { Action } from './policy.ts'
import type { SweepCounts } from './sweep.ts'
import { unpublishedLines } from './unpublished-report.ts'
import type { UnpublishedReport } from './unpublished-report.ts'

/** The rules a snapshot was made by: the built-in ones with those of the config, or none. */
export type Profile = 'default' | 'off'

/** How a sanitized snapshot is spoken of, wherever it is. */
export const sanitizedWith = (profile: Profile): string => `sanitized with the ${profile} profile`

/** What became of one type. */
export interface TypeReport {
  type: string
  action: Action
  /** What decided the action. */
  why: string
  /** How many resources were read, or none for a type that was not. */
  read?: number
  /** How many of them a visitor reads. */
  visible?: number
  kept: number
  /** How many were left out of a type that stays, by the reason. */
  left?: Record<string, number>
  /** How many of the kept ones are unpublished. */
  unpublished?: number
}

/** A type that has more resources than were read of it. */
export interface LimitReport {
  type: string
  /** The limit, such as `newest 500`. */
  rule: string
  /** Set where the site did not sort the type by its creation time. */
  order?: 'first'
  kept: number
  /** How many the reader gets, where the pages that were read tell. */
  of?: number
}

/** What became of the public files, in counts and in bytes. */
export interface FilesReport {
  /** The `files.mode` of the config. */
  mode: string
  /** How many the snapshot has the bytes of, and how many bytes that is. */
  kept: number
  bytes: number
  /** How many it has a placeholder for, by the reason, with the bytes that it does not have. */
  placeholders: Record<string, { count: number, bytes: number }>
  /** How many are left out, by the reason. */
  left: Record<string, number>
  /** How many got another name, and how many links lead to one that nothing describes. None where they keep their names. */
  renamed?: { files: number, unknown: number }
}

/** A field, and a number that belongs to it. */
export interface FieldCount { field: string, count: number }

/** The report, as `report.json` has it. */
export interface Report {
  tool: string
  date: string
  /** Who the site was read as. */
  access: 'administrator' | 'visitor'
  profile: Profile
  warnings: string[]
  /** The requests that were sent, by method and family of paths. */
  requests: Array<{ method: string, family: string, count: number }>
  types: TypeReport[]
  /** The types that were read as far as a limit and have more. */
  limits: LimitReport[]
  /** The types that no rule names and a visitor reads nothing of, with what keeps each. */
  leftByDefault: Array<{ type: string, read: number, keepWith: string }>
  replaced: Array<{ field: string, rule: string, resources: number, answers: number }>
  /** The fields that a rule was for and that keep a choice from a list or a code. */
  choices: Array<FieldCount & { rule: string }>
  /** The fields whose replacement is not valid for them. None, unless the rules have a mistake. */
  invalid: string[]
  unpublished: UnpublishedReport
  /** The parts of content that nothing in the snapshot points at, by type: how many nothing refers to, and how many are held at another revision. */
  unreferenced: Array<{ type: string, unreferenced: number, revisions: number }>
  personal: PersonalField[]
  /** The fields that a rule of the config keeps. */
  keptByRule: FieldCount[]
  /** The fields a visitor reads on no resource, by type. */
  administratorOnly: Record<string, string[]>
  /** The links that a visitor does not get, by type: how many resources lost some, and the names of those. */
  administratorLinks: Array<{ type: string, resources: number, links: string[] }>
  /** The accounts by role, by their made-up names. */
  accounts: Record<string, string[]>
  /** The roles that no kept account has. */
  rolesWithoutAccount: string[]
  sweep: SweepCounts
  /** How many accounts that are not in the snapshot had their names and addresses looked for too. */
  accountsSearched: number
  /** The recorded routes and the requests file. */
  recordings: { routesRewritten: number, routesLeft: number, routesPastLimit: number, referencesEmptied: number, pagesReplaced: number, requestsLeft: RequestsLeft }
  files: FilesReport
  unusedRules: string[]
  /** What the snapshot holds of resources that it does not have. */
  outside: FieldCount[]
  lacks: string[]
}

const cell = (text: string | number | undefined): string => String(text ?? '').replaceAll('|', '\\|')

/** A table, or a line that says there is nothing. */
const table = (heads: string[], rows: Array<Array<string | number | undefined>>, none: string): string[] => rows.length
  ? [`| ${heads.join(' | ')} |`, `| ${heads.map(() => '---').join(' | ')} |`, ...rows.map((row) => `| ${row.map(cell).join(' | ')} |`)]
  : [none]

const list = (items: string[], none: string): string[] => items.length ? items.map((item) => `- ${item}`) : [none]

const code = (text: string): string => `\`${text}\``

const kilobytes = (bytes: number): string => `${(bytes / 1000).toFixed(1)} kB`

const leftText = (left: Record<string, number> = {}): string => Object.entries(left).filter(([, count]) => count).map(([reason, count]) => `${count} ${reason}`).join(', ')

/** The line on the links that a visitor does not get. */
const linksLine = (left: Report['administratorLinks']): string => left.length
  ? `Resources that lost links a visitor does not get: ${left.reduce((sum, { resources }) => sum + resources, 0)}. By type: ${left.map(({ type, resources, links }) => `${code(type)} ${resources} (${links.map(code).join(', ')})`).join(', ')}.`
  : 'No resource lost a link that a visitor does not get.'

/** The section on the limited types, where there are any. */
const limitSections = ({ limits }: Report): string[][] => limits.length ? [['## Limited types', 'Collections of these types in the mock hold fewer resources than the site\'s, so their counts and pages differ. The rest was not read. A kept resource can refer to one that was not read, and a part of content that nothing refers to can belong to one.',
  ...table(['Type', 'Limit', 'Read in', 'Kept', 'On the site'], limits.map(({ type, rule, order, kept, of }) => [code(type), rule, order ? 'the order of the site, as it does not sort the type by its creation time' : rule.startsWith('newest') ? 'the newest first' : 'the order of the site', kept, of ?? 'more']), 'None.')]] : []

const typeSections = ({ types, leftByDefault, administratorOnly, administratorLinks, unpublished, unreferenced }: Report): string[][] => [
  ['## Types', 'What was read of each type and what is in the snapshot. A resource counts once, in however many languages it is.',
    ...table(['Type', 'Action', 'Why', 'Read', 'A visitor reads', 'Kept', 'Left out', 'Unpublished and kept'], types.map(({ type, action, why, read, visible, kept, left, unpublished }) => [code(type), action, why, read ?? 'not read', visible, kept, leftText(left), unpublished]), 'No type was read.')],
  ['## Types left out by default', 'No rule names these types, and a visitor reads nothing of them. The setting beside each keeps it.',
    ...table(['Type', 'Read', 'Setting that keeps it'], leftByDefault.map(({ type, read, keepWith }) => [code(type), read, code(keepWith)]), 'None.')],
  unpublishedLines(unpublished, table),
  ['## Parts that nothing refers to', 'A part of content, such as a paragraph, has no page of its own. Nothing in the snapshot refers to the first ones, so they may be removed from their page. The others are held at another revision than the one that is referred to, which can be an edit that is not published yet. The reader could read them all the same.',
    ...table(['Type', 'Nothing refers to', 'At another revision'], unreferenced.map(({ type, unreferenced: alone, revisions }) => [code(type), alone, revisions]), 'None.')],
  ['## Fields only an administrator reads', 'A visitor reads these fields on no resource. They are in the files.',
    ...table(['Type', 'Fields'], Object.entries(administratorOnly).map(([type, fields]) => [code(type), fields.map(code).join(', ')]), 'None.'), linksLine(administratorLinks)],
]

const fieldSections = ({ replaced, choices, invalid, personal, keptByRule, accounts, rolesWithoutAccount }: Report): string[][] => [
  ['## Read these: fields that were kept and look personal', 'The tool cannot tell what a text means. It counts the resources with a field that looks personal, by its name or by a value.',
    ...table(['Field', 'Why it looks personal', 'Resources'], personal.map(({ field, look, count }) => [code(field), LOOKS[look], count]), 'None.')],
  ['## Fields kept by a rule of the config', 'These have the values of the site.',
    ...table(['Field', 'Resources'], keptByRule.map(({ field, count }) => [code(field), count]), 'None.')],
  ['## Replaced values',
    ...table(['Field', 'Rule', 'In resources', 'In recorded answers'], replaced.map(({ field, rule, resources, answers }) => [code(field), rule, resources, answers]), 'None.')],
  ['## Choices that were kept', 'A rule was to replace these fields. They hold a choice from a list, a code or a reference, and no made-up value is valid there. So they have the values of the site. A rule of the config that sets one to `null` takes it out.',
    ...table(['Field', 'Rule', 'Resources'], choices.map(({ field, rule, count }) => [code(field), rule, count]), 'None.')],
  ['## Replacements that are not valid for their field', 'A made-up value has the form of the one it stands for, so this list is empty. A frontend can fail on a field that is in it, and the tool has a mistake.',
    ...list(invalid.map(code), 'None.')],
  ['## Accounts by role', 'A test can sign in as one of these.',
    ...table(['Role', 'Accounts'], Object.entries(accounts).map(([role, names]) => [code(role), names.join(', ')]), 'No account to sign in as was kept.'),
    ...(rolesWithoutAccount.length ? [`No kept account has these roles: ${rolesWithoutAccount.map(code).join(', ')}. Put the internal id of one that does in \`sanitize.users.named\` to test as it.`] : [])],
]

const sweepSection = ({ sweep, accountsSearched }: Report): string[] => ['## The search for replaced values', `${soughtLine(sweep)}.`, ...(accountsSearched ? [`Accounts that are not in the snapshot and whose names and addresses were looked for too: ${accountsSearched}.`] : []), ...hitsOf(sweep).flatMap(([outcome, places]) => [
  '', `### ${OUTCOME_WORDS[outcome]}: ${totalOf(sweep.hits[outcome])}`, '', ...table(['Place', 'Hits'], places.map(([place, count]) => [place.includes('.') ? code(place) : place, count]), 'None.'),
])]

const fileLines = ({ placeholders, left, renamed }: FilesReport): string[] => [
  ...(renamed ? nameLines(renamed) : []),
  ...Object.entries(placeholders).map(([reason, { count, bytes }]) => `With a placeholder in place of its bytes: ${count}, ${kilobytes(bytes)} in all, ${reason}`),
  ...Object.entries(left).map(([reason, count]) => `Left out: ${count}, ${reason}`),
]

const recordingSections = ({ recordings: { routesRewritten, routesLeft, routesPastLimit, referencesEmptied, pagesReplaced, requestsLeft }, files, unusedRules, requests, outside, lacks }: Report): string[][] => [
  ['## Recorded answers',
    `- Routes rewritten, as they had something that is left out: ${routesRewritten}`,
    `- Routes left out, as they were about that alone: ${routesLeft}`,
    ...(routesPastLimit ? [`- Routes left out, as their answers have resources past a limit: ${routesPastLimit}`] : []),
    `- References to something left out, which were emptied: ${referencesEmptied}`,
    `- HTML pages replaced by a fixed one: ${pagesReplaced}`,
    `- Recorded requests left out: ${totalOf(requestsLeft)}`,
    ...reasonsOf(requestsLeft).map(([reason, count]) => `  - ${count}: ${reason}`)],
  ['## Files', `Bundled: ${files.kept}, ${kilobytes(files.bytes)} in all. The tool cannot see what is in a picture.`, ...list(fileLines(files), 'None was left out, and each has its own name.')],
  ['## Rules that matched nothing', ...list(unusedRules.map(code), 'None.')],
  ['## References to what is not in the snapshot', 'A snapshot has the UUIDs and the internal ids of drafts that published content points at, and of anything else the reader could not read. These fields have such references. The ones to configuration are not listed.',
    ...table(['Field', 'References'], outside.map(({ field, count }) => [code(field), count]), 'None.')],
  ['## What the snapshot lacks', ...list(lacks, 'Nothing that is known.')],
  ['## Requests sent', ...table(['Method', 'Family', 'Requests'], requests.map(({ method, family, count }) => [method, family, count]), 'None.')],
]

/**
 * The report as Markdown.
 *
 * @param report - The report.
 */
export const markdownOf = (report: Report): string => {
  const { tool, date, access, profile, warnings } = report
  const sections = [
    ['# What this snapshot holds', `Made by ${tool} on ${date}, reading as ${access === 'administrator' ? 'an administrator' : 'a visitor'}. The snapshot is ${sanitizedWith(profile)}.`, AI_USE_LINE, SANITIZATION, 'This report has names and counts, and no value from the site. A snapshot is a copy of the site\'s data, and whoever shares it is responsible for it.'],
    ['## Warnings', ...list(warnings, 'None.')],
    ...fieldSections(report).slice(0, 1),
    ...limitSections(report),
    ...typeSections(report),
    ...fieldSections(report).slice(1),
    sweepSection(report),
    ...recordingSections(report),
  ]
  // A line before a table or a list needs a blank one after it.
  const isBlock = (line: string): boolean => /^(\||- | {2}- )/.test(line)
  const spaced = (lines: string[]): string => lines.flatMap((line, index) => index && line && lines[index - 1] && !(isBlock(line) && isBlock(lines[index - 1]!)) ? ['', line] : [line]).join('\n')
  return `${sections.map(spaced).join('\n\n')}\n`
}
