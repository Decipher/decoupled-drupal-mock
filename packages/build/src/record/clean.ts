/**
 * Cleans everything a snapshot holds: what is dropped goes, and the values the rules name are replaced. Each JSON body
 * passes here on its way to a file, so a new kind of route needs nothing of its own. It logs types, fields and counts,
 * and never a value.
 */

import type { Access, Recorded, Resource, ResourceIdentifier } from 'decoupled-drupal-mock'
import { unusedFiles } from '../sanitize/accounts.ts'
import { cleanBody, eachResource, isAboutDropped } from '../sanitize/document.ts'
import { pruneAccess } from '../sanitize/drops.ts'
import type { Drops } from '../sanitize/drops.ts'
import { storageTypes } from '../sanitize/field-rules.ts'
import { stableKeys } from '../sanitize/keys.ts'
import { createOriginals, SHORTEST, vocabularyOf } from '../sanitize/originals.ts'
import { configFieldRule, decideType, fieldsOf } from '../sanitize/policy.ts'
import type { Policy } from '../sanitize/policy.ts'
import { replaceValues } from '../sanitize/replace.ts'
import type { Replacements } from '../sanitize/replace.ts'
import { askedTypes, heldDropped, judgeQuery, REASONS, relationsOf } from '../sanitize/requests.ts'
import type { Reason } from '../sanitize/requests.ts'
import { createSweeper } from '../sanitize/sweep.ts'
import type { Outcome, SweepCounts, Sweeper } from '../sanitize/sweep.ts'
import { routeFamily, sweepBody } from '../sanitize/sweep-body.ts'
import type { SweepRules } from '../sanitize/sweep-body.ts'
import { withoutTheme } from '../sanitize/themed.ts'
import { unusedRules } from '../sanitize/unused.ts'
import type { RecordContext } from './context.ts'
import { HIDDEN_FIELDS } from './hidden-fields.ts'

/** The rules a snapshot is cleaned by. */
export interface CleanRules {
  policy: Policy
  /** What was decided of each type that was read. */
  decisions: Drops['decisions']
  /** Whether a resource is left out. */
  isDropped: (target: ResourceIdentifier) => boolean
  /** Whether a type that stays can have lost a resource. */
  loses: (type: string) => boolean
  /** Whether a resource is a configuration entity. */
  isConfig: (resource: Resource) => boolean
  /** The recorded requests that were left out before, which this adds to. */
  left: RequestsLeft
}

/** Decides on the types that only an answer holds, such as a cart's. A visitor got that answer, so none is hidden. */
const decideRest = ({ policy, decisions }: CleanRules, resources: Resource[]): void => {
  const rest = new Map<string, Resource[]>()
  for (const resource of resources) {
    if (decisions.has(resource.type)) continue
    const list = rest.get(resource.type) ?? []
    list.push(resource)
    rest.set(resource.type, list)
  }
  for (const [type, list] of rest) decisions.set(type, decideType(policy, type, { read: list.length, visible: list.length, unpublished: 0, fields: fieldsOf(list) }))
}

/** What was done, in counts. */
const tally = () => {
  const taken = { resource: 0, reference: 0 }
  let pages = 0
  /** The values replaced of each type and field: in the resources, and in the answers that repeat them. */
  const values = new Map<string, [own: number, repeated: number]>()
  const total = (index: 0 | 1): number => [...values.values()].reduce((sum, counts) => sum + counts[index], 0)
  return {
    dropped: (what: keyof typeof taken): void => { taken[what]++ },
    page: (): void => { pages++ },
    replaced: (name: string, own: boolean): void => {
      const counts = values.get(name) ?? [0, 0]
      counts[own ? 0 : 1]++
      values.set(name, counts)
    },
    names: (): string[] => [...values.keys()],
    lines: (): string[] => [
      `Taken out of the files: ${taken.resource} copies of resources, and ${taken.reference} references to one that is left out`,
      `Values replaced: ${total(0)} in resources, and ${total(1)} where recorded answers repeat them`,
      ...[...values.keys()].sort().map((name) => `  ${name}: ${values.get(name)!.join(' and ')}`),
      ...(pages ? [`HTML pages of the site replaced by a fixed one: ${pages}`] : []),
    ],
  }
}

/** The types of `filters.json.gz` that stay, in the part for hidden fields too. */
const prunedFilters = (filters: Record<string, unknown>, isLeft: (type: string) => boolean): Record<string, unknown> => Object.fromEntries(
  Object.entries(filters).filter(([type]) => !isLeft(type)).map(([type, found]) => [type, type === HIDDEN_FIELDS ? prunedFilters(found as Record<string, unknown>, isLeft) : found]),
)

/** What each outcome of the sweep is called in the lines of a run. */
const OUTCOME_LINES: Array<[Outcome, string]> = [
  ['replaced', 'Replaced in the rest of the snapshot, where the sweep found them'],
  ['common', 'Left, as names that are too short or too common to look for'],
  ['configuration', 'Left in configuration, where a name can be the name of anything'],
  ['file', 'Left in the path or the name of a file, which the mock finds the file by'],
  ['joined', 'Left inside a longer word'],
]

/** The sum of some counts. */
export const totalOf = (places: Record<string, number>): number => Object.values(places).reduce((sum, count) => sum + count, 0)

/** The lines that say what the sweep did, by place and in counts. */
const sweepLines = ({ values, hits }: SweepCounts): string[] => [
  `Replaced values looked for in the rest of the snapshot: ${values.sought}. Not looked for: ${values.short} shorter than ${SHORTEST} characters, and ${values.common} too common`,
  ...OUTCOME_LINES.filter(([outcome]) => totalOf(hits[outcome])).flatMap(([outcome, words]) => [
    `${words}: ${totalOf(hits[outcome])}`,
    ...Object.entries(hits[outcome]).sort(([a], [b]) => a < b ? -1 : 1).map(([place, count]) => `  ${place}: ${count}`),
  ]),
]

/** How many recorded requests were left out, by the reason. */
export type RequestsLeft = Record<Reason, number>

/** What the cleaning did, in names and counts. */
export interface Findings {
  sweep: SweepCounts
  /** The rules of the config that nothing fits, by their keys. */
  unusedRules: string[]
}

/** The lines that say which recorded requests are left out. */
const requestLines = (left: RequestsLeft): string[] => {
  const reasons = (Object.keys(REASONS) as Reason[]).filter((reason) => left[reason])
  return reasons.length ? [`Recorded requests left out, as the snapshot no longer answers them as the site did: ${totalOf(left)}`, ...reasons.map((reason) => `  ${left[reason]}: ${REASONS[reason]}`)] : []
}

/** What a hit outside a resource is counted under, by the file it is in. */
const PLACES: Array<[string, string]> = [['index/', 'index'], ['access/', 'access'], ['filters', 'filters'], ['reads', 'requests']]

/** Sweeps one body the snapshot holds. A recorded route is swept with its key, so the mock answers the path that the rest names. */
const sweepFile = (file: string, body: unknown, prefixes: string[], rules: SweepRules): unknown => {
  if (file !== 'recorded/routes.json.gz') return sweepBody(body, PLACES.find(([start]) => file.startsWith(start))?.[1] ?? 'resources', rules)
  const swept: Record<string, unknown> = {}
  for (const [key, answer] of Object.entries(body as Record<string, Recorded>)) Object.assign(swept, sweepBody({ [key]: answer }, routeFamily(key, prefixes), rules))
  return swept
}

type Request = Recorded & { request: string }

/** The recorded requests that go, counted by their reason. */
const createRequestFilter = (left: RequestsLeft) => (requests: Request[], reasonOf: (request: Request) => Reason | undefined): Request[] => requests.filter((request) => {
  const reason = reasonOf(request)
  if (reason) left[reason]++
  return !reason
})

/** The path of each replaced value, by type: what the rules replaced and what the sweep did. */
const replacedPaths = (names: string[]): Map<string, Set<string>> => {
  const paths = new Map<string, Set<string>>()
  for (const name of names) {
    const [type, ...path] = name.split('.')
    if (path.length) paths.set(type!, (paths.get(type!) ?? new Set()).add(path.filter((part) => !/^\d+$/.test(part)).join('.')))
  }
  return paths
}

/** The relationships of the resources that stay which name one that does not, as `<type>.<field>`. */
const emptiedRelations = (resources: Resource[], isDropped: CleanRules['isDropped']): Set<string> => new Set(resources.filter((resource) => !isDropped(resource)).flatMap(({ type, relationships }) =>
  Object.entries(relationships ?? {}).filter(([, { data }]) => [data ?? []].flat().some(isDropped)).map(([field]) => `${type}.${field}`)))

/** Decides on a request by its query and its URL, once all that is replaced is known. */
const requestJudge = ({ languages, pathOf }: Pick<RecordContext, 'languages' | 'pathOf'>, resources: Resource[], isDropped: CleanRules['isDropped'], replaced: string[], sweeper: Sweeper) => {
  const relations = relationsOf(resources)
  const rules = { relations, emptied: emptiedRelations(resources, isDropped), replaced: replacedPaths(replaced) }
  const collections = Object.values(languages).map(({ lang, links }) => ({ lang, paths: Object.fromEntries(Object.entries(links).flatMap(([type, link]) => type !== 'self' && link?.href ? [[type, pathOf(link.href).split('?')[0]!]] : [])) }))
  return ({ request, body }: Request): Reason | undefined => {
    const [pathname, search = ''] = request.split('?') as [string, string?]
    return judgeQuery(search, askedTypes(pathname, body, collections, relations), rules) ?? (sweeper.holds(request) ? 'named' : undefined)
  }
}

/**
 * Cleans every JSON body a snapshot holds.
 *
 * @param context - The recording, once all but its files is read.
 * @param rules - What is dropped, and what the values are replaced by.
 * @returns What it did, and the ids of the files that nothing refers to any more, as an account's picture. They are not
 *   fetched.
 */
export const cleanSnapshot = (context: Pick<RecordContext, 'snapshot' | 'log' | 'options' | 'languages' | 'pathOf'>, rules: CleanRules): { findings: Findings, unusedFiles: Set<string> } => {
  const { snapshot, log, options, languages } = context
  const { policy, decisions, isDropped, isConfig, left } = rules
  const resources: Resource[] = []
  snapshot.revise((_, body) => {
    eachResource(body, (resource) => { resources.push(resource) })
    return body
  })
  decideRest(rules, resources)
  const kindOf: Replacements['kindOf'] = (type) => decisions.get(type)?.kind
  const replacements: Replacements = { policy, kindOf, keyOf: stableKeys(resources, (type) => kindOf(type) === 'user'), storageOf: storageTypes(resources), isConfig }
  if (!replacements.storageOf) log('No field storage was read, so fields are known by their names alone and not by their types.')
  const isLeft = (type: string): boolean => decisions.get(type)?.action === 'drop'
  const { dropped, replaced, page, names, lines } = tally()
  const originals = createOriginals()
  const emptied = new Set<string>()
  const clean = (body: unknown, own: boolean): unknown => cleanBody(body, { isDropped, dropped, change: (given) => {
    const { resource, changes } = replaceValues(given, replacements)
    // The changes hold the originals, which only the sweep may have. The names of their fields are counted.
    originals.add(given, changes, kindOf(given.type) === 'user')
    for (const { field, property, paths = [property ? `${field}.${property}` : field] } of changes) {
      for (const path of paths) replaced(`${given.type}.${path}`, own)
      for (const { type, id } of [given.relationships?.[field]?.data ?? []].flat()) if (type === 'file--file') emptied.add(id)
    }
    return resource
  } })
  const withRequests = createRequestFilter(left)
  snapshot.revise((file, body) => {
    if (file.startsWith('access/')) return pruneAccess(body as Record<string, Access>, (type, id) => id === undefined ? isLeft(type) : isDropped({ type, id }))
    if (file === 'filters.json.gz') return prunedFilters(body as Record<string, unknown>, isLeft)
    if (file === 'recorded/routes.json.gz') return clean(Object.fromEntries(Object.entries(body as Record<string, Recorded>).filter(([, answer]) => !isAboutDropped(answer.body, isDropped)).map(([key, answer]) => [key, withoutTheme(answer, page)])), false)
    // A route is rewritten, as the mock has to answer it. A request is evidence of what Drupal answered, so it goes.
    if (file === 'reads.json.gz') return clean(withRequests(body as Request[], (request) => isAboutDropped(request.body, isDropped) || heldDropped(request.body, isDropped, rules.loses) ? 'dropped' : undefined).map((request) => withoutTheme(request, page)), false)
    const cleaned = clean(body, file.startsWith('resources/'))
    return Array.isArray(cleaned) && !cleaned.length ? undefined : cleaned
  })
  for (const line of lines()) log(line)
  const sweeper = createSweeper(originals.sorted(vocabularyOf(resources, isConfig)))
  const sweeping: SweepRules = { sweeper, isConfig, keeps: (type, field) => configFieldRule(policy, type, field)?.action === 'keep' }
  const kept: Resource[] = []
  snapshot.revise((file, body) => {
    // The requests come after every file of the dump, so what the sweep replaced there is known.
    const stay = file === 'reads.json.gz' ? withRequests(body as Request[], requestJudge(context, resources, isDropped, [...names(), ...Object.keys(sweeper.counts().hits.replaced)], sweeper)) : body
    if (file === 'reads.json.gz' && !(stay as Request[]).length) return undefined
    const swept = sweepFile(file, stay, Object.values(options.languages), sweeping)
    if (file.startsWith('resources/')) eachResource(swept, (resource) => { kept.push(resource) })
    return swept
  })
  const unused = unusedRules(policy, [...decisions.keys(), ...Object.values(languages).flatMap(({ links }) => Object.keys(links))], resources)
  const findings: Findings = { sweep: sweeper.counts(), unusedRules: unused }
  for (const line of [...sweepLines(findings.sweep), ...requestLines(left), ...unused.map((rule) => `\`${rule}\` matched nothing on the site. Check how it is spelt.`)]) log(line)
  return { findings, unusedFiles: unusedFiles(emptied, kept) }
}
