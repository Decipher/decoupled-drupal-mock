// What cleaning a snapshot did, in names and counts, and the lines a run prints of it. It holds no value of the site.
import type { Resource } from 'decoupled-drupal-mock'
import { NOT_RECORDED } from './file-names.ts'
import { SHORTEST } from './originals.ts'
import type { PersonalField } from './personal.ts'
import type { FieldChoice } from './field-rules.ts'
import type { Change, Choice } from './replace.ts'
import { REASONS } from './requests.ts'
import type { Reason } from './requests.ts'
import type { Outcome, SweepCounts } from './sweep.ts'

/** How many recorded requests were left out, by the reason. */
export type RequestsLeft = Record<Reason, number>

/** A field whose values were replaced. */
export interface ReplacedField extends FieldChoice {
  /** How many values were replaced in the resources, over all languages. */
  own: number
  /** How many were where a recorded answer repeats them. */
  repeated: number
  /** Set where a replacement is not valid for the field, which is a mistake in the rules. */
  invalid?: true
}

/** What the cleaning did. */
export interface Findings {
  /** The fields with replaced values, by type and field. */
  replaced: Map<string, ReplacedField>
  /** The fields that a rule was for and that keep a choice from a list or a code, with the resources that have each. */
  choices: Map<string, Pick<FieldChoice, 'by' | 'rule'> & { ids: Set<string> }>
  /** What was taken out: copies of resources, and references to one that is left out. */
  taken: { resource: number, reference: number }
  /** How many recorded routes lost something, and how many were about something dropped alone and went. */
  routes: { rewritten: number, left: number }
  /** How many pages of the site's theme were replaced. */
  pages: number
  sweep: SweepCounts
  /** How many accounts that the snapshot does not have were looked for by their names and addresses. */
  accountsSearched: number
  requests: RequestsLeft
  /** The rules of the config that nothing fits, by their keys. */
  unusedRules: string[]
  /** Whether the field storage was read, which the rules by the type of a field need. */
  hasStorage: boolean
  personal: PersonalField[]
  /** The fields a rule of the config keeps, with how many resources have each. */
  keptByRule: Map<string, number>
  /** How many resources of each type are in the snapshot, each counted once. */
  kept: Map<string, number>
  /** The references to a resource that the snapshot does not have, by type and field. */
  outside: Map<string, number>
  /** The names of the accounts as they are now, by role. */
  accounts: Map<string, string[]>
  /** How many public files got another name, and how many paths lead to one that nothing describes. None where they keep their names. */
  fileNames?: { files: number, unknown: number }
  /** Takes the originals out of a text, for what is written about the snapshot. */
  mask: (text: string) => string
}

/** Counts one change of a resource, or each value that was replaced in one of configuration. */
export const countChange = (counts: Findings['replaced'], { type }: Resource, { by, rule, replacer, field, property, paths }: Change, { own, invalid }: { own: boolean, invalid: boolean }): void => {
  for (const path of paths ?? [property ? `${field}.${property}` : field]) {
    const count: ReplacedField = counts.get(`${type}.${path}`) ?? { by, rule, replacer, own: 0, repeated: 0 }
    count[own ? 'own' : 'repeated']++
    if (invalid) count.invalid = true
    counts.set(`${type}.${path}`, count)
  }
}

/** Counts the fields of one resource that a rule was for and that keep their choice. */
export const countChoices = (counts: Findings['choices'], { type, id }: Resource, choices: Choice[]): void => {
  for (const { field, property, by, rule } of choices) {
    const name = `${type}.${property ? `${field}.${property}` : field}`
    counts.set(name, { by, rule, ids: (counts.get(name)?.ids ?? new Set<string>()).add(id) })
  }
}

/** The sum of some counts. */
export const totalOf = (counts: Record<string, number>): number => Object.values(counts).reduce((sum, count) => sum + count, 0)

/** What each outcome of the sweep is called. */
export const OUTCOME_WORDS: Record<Outcome, string> = {
  replaced: 'Replaced in the rest of the snapshot, where the sweep found them',
  common: 'Left, as names that are too short or too common to look for',
  configuration: 'Left in configuration, where a name can be the name of anything',
  file: 'Left in the folder or the name of a file, which the mock finds the file by',
  joined: 'Left inside a longer word',
}

/** Some counts by name, sorted by it. */
export const sortedCounts = (counts: Record<string, number>): Array<[string, number]> => Object.entries(counts).sort(([a], [b]) => a < b ? -1 : 1)

/** The outcomes of a sweep that had a hit, with their counts by place. */
export const hitsOf = ({ hits }: SweepCounts): Array<[Outcome, Array<[string, number]>]> =>
  (Object.keys(OUTCOME_WORDS) as Outcome[]).filter((outcome) => totalOf(hits[outcome])).map((outcome) => [outcome, sortedCounts(hits[outcome])])

/** How many values the sweep looked for, and why it did not look for the rest. */
export const soughtLine = ({ values: { sought, short, common } }: SweepCounts): string => `Replaced values looked for in the rest of the snapshot: ${sought}. Not looked for: ${short} shorter than ${SHORTEST} characters, and ${common} too common`

/** The reasons that a recorded request was left out for, with their counts. */
export const reasonsOf = (requests: RequestsLeft): Array<[string, number]> => (Object.keys(REASONS) as Reason[]).filter((reason) => requests[reason]).map((reason) => [REASONS[reason], requests[reason]])

/** What became of the names of the public files. */
export const nameLines = ({ files, unknown }: NonNullable<Findings['fileNames']>): string[] => [
  `Names of public files replaced by a hash: ${files}. Their folders keep their names.`,
  ...(unknown ? [`Links to a public file that the site did not describe, which is now \`${NOT_RECORDED}\`: ${unknown}`] : []),
]

/**
 * The lines a run prints of its cleaning.
 *
 * @param findings - What it did.
 */
export const linesOf = ({ hasStorage, replaced, taken, pages, sweep, requests, unusedRules, fileNames }: Findings): string[] => {
  const sum = (key: 'own' | 'repeated'): number => [...replaced.values()].reduce((total, field) => total + field[key], 0)
  const reasons = reasonsOf(requests)
  return [
    ...(hasStorage ? [] : ['No field storage was read, so fields are known by their names alone and not by their types.']),
    `Taken out of the files: ${taken.resource} copies of resources, and ${taken.reference} references to one that is left out`,
    `Values replaced: ${sum('own')} in resources, and ${sum('repeated')} where recorded answers repeat them`,
    ...[...replaced].sort(([a], [b]) => a < b ? -1 : 1).map(([name, { own, repeated }]) => `  ${name}: ${own} and ${repeated}`),
    ...(pages ? [`HTML pages of the site replaced by a fixed one: ${pages}`] : []),
    ...(fileNames ? nameLines(fileNames) : []),
    soughtLine(sweep),
    ...hitsOf(sweep).flatMap(([outcome, places]) => [`${OUTCOME_WORDS[outcome]}: ${totalOf(sweep.hits[outcome])}`, ...places.map(([place, count]) => `  ${place}: ${count}`)]),
    ...(reasons.length ? [`Recorded requests left out, as the snapshot no longer answers them as the site did: ${totalOf(requests)}`, ...reasons.map(([reason, count]) => `  ${count}: ${reason}`)] : []),
    ...unusedRules.map((rule) => `\`${rule}\` matched nothing on the site. Check how it is spelt.`),
  ]
}
