/**
 * Cleans everything a snapshot holds: what is dropped goes, the values the rules name are replaced, and those are then
 * looked for in the rest. Each JSON body passes here on its way to a file, so a new kind of route needs nothing of its
 * own. What it did is given in names and counts, and never a value.
 */

import type { Access, Recorded, Resource, ResourceIdentifier } from 'decoupled-drupal-mock'
import { unusedFiles } from '../sanitize/accounts.ts'
import { cleanBody, eachResource, isAboutDropped } from '../sanitize/document.ts'
import { pruneAccess } from '../sanitize/drops.ts'
import type { Drops } from '../sanitize/drops.ts'
import { storageTypes } from '../sanitize/field-rules.ts'
import { countChange, countChoices } from '../sanitize/findings.ts'
import type { Findings, RequestsLeft } from '../sanitize/findings.ts'
import { keptByRule } from '../sanitize/kept-by-rule.ts'
import { idOf, stableKeys } from '../sanitize/keys.ts'
import { matches } from '../sanitize/names.ts'
import { omissionsOf, withoutOmissions } from '../sanitize/omissions.ts'
import { createOriginals, vocabularyOf } from '../sanitize/originals.ts'
import { losesForm, personalFields } from '../sanitize/personal.ts'
import { configFieldRule, decideType, fieldsOf } from '../sanitize/policy.ts'
import type { Policy } from '../sanitize/policy.ts'
import { replaceValues } from '../sanitize/replace.ts'
import type { Replacements } from '../sanitize/replace.ts'
import { askedTypes, heldDropped, judgeQuery, relationsOf } from '../sanitize/requests.ts'
import type { Reason, Relations } from '../sanitize/requests.ts'
import { createSweeper } from '../sanitize/sweep.ts'
import type { Sweeper } from '../sanitize/sweep.ts'
import { routeFamily, sweepAccess, sweepBody } from '../sanitize/sweep-body.ts'
import type { SweepRules } from '../sanitize/sweep-body.ts'
import { withoutTheme } from '../sanitize/themed.ts'
import { unusedRules } from '../sanitize/unused.ts'
import type { RecordContext } from './context.ts'
import { HIDDEN_FIELDS } from './hidden-fields.ts'
import { countNotRecorded, nameFiles } from './name-files.ts'
import { collectionsOf } from './omissions.ts'
import { filesInUse } from './public-files.ts'
import type { CleanedFiles } from './public-files.ts'

/** The internal id of the account Drupal has for whoever is not signed in. */
const ANONYMOUS = '0'

/** The rules a snapshot is cleaned by. */
export interface CleanRules {
  policy: Policy
  /** What was decided of each type that was read. */
  decisions: Drops['decisions']
  /** Whether a resource is left out. */
  isDropped: (target: ResourceIdentifier) => boolean
  /** Whether what Drupal names as omitted is left out, by the link to it. */
  isNameDropped: (href: string) => boolean
  /** Whether a type that stays can have lost a resource. */
  loses: (type: string) => boolean
  /** Whether a resource is a configuration entity. */
  isConfig: (resource: Resource) => boolean
  /** The accounts that were read for their names and addresses alone. */
  leftOut: Resource[]
  /** The recorded requests that were left out before, which this adds to. */
  left: RequestsLeft
}

/** What the cleaning reads of the recording. */
type Recording = Pick<RecordContext, 'snapshot' | 'log' | 'options' | 'languages' | 'pathOf' | 'publicPath'>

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

/** The types of `filters.json.gz` that stay, in the part for hidden fields too. */
const prunedFilters = (filters: Record<string, unknown>, isLeft: (type: string) => boolean): Record<string, unknown> => Object.fromEntries(
  Object.entries(filters).filter(([type]) => !isLeft(type)).map(([type, found]) => [type, type === HIDDEN_FIELDS ? prunedFilters(found as Record<string, unknown>, isLeft) : found]),
)

/** What a hit outside a resource is counted under, by the file it is in. */
const PLACES: Array<[string, string]> = [['index/', 'index'], ['filters', 'filters'], ['reads', 'requests']]

/** Sweeps one body the snapshot holds. A recorded route is swept with its key, so the mock answers the path that the rest names. */
const sweepFile = (file: string, body: unknown, prefixes: string[], rules: SweepRules): unknown => {
  if (file.startsWith('access/')) return sweepAccess(body as Parameters<typeof sweepAccess>[0], rules)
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

/** The types that a request asks for. */
const typesAsked = (recording: Recording, relations: Relations): ((request: Request) => string[]) => {
  const collections = collectionsOf(recording)
  return ({ request, body }) => askedTypes(request.split('?')[0]!, body, collections, relations)
}

/** Decides on a request by its query and its URL, once all that is replaced is known. */
const requestJudge = (recording: Recording, resources: Resource[], isDropped: CleanRules['isDropped'], replaced: string[], sweeper: Sweeper) => {
  const relations = relationsOf(resources)
  const rules = { relations, emptied: emptiedRelations(resources, isDropped), replaced: replacedPaths(replaced), isSkipped: (type: string) => (recording.options.skipTypes ?? []).some((pattern) => matches(pattern, type)) }
  const typesOf = typesAsked(recording, relations)
  return (request: Request): Reason | undefined =>
    judgeQuery(request.request.split('?')[1] ?? '', typesOf(request), rules) ?? (sweeper.holds(request.request) ? 'named' : undefined)
}

/** Every resource the snapshot holds, in each copy. */
const readAll = (snapshot: Recording['snapshot']): Resource[] => {
  const resources: Resource[] = []
  snapshot.revise((_, body) => {
    eachResource(body, (resource) => { resources.push(resource) })
    return body
  })
  return resources
}

/** Takes out what is dropped and replaces what the rules name. It gives the originals and what it did. */
const applyRules = (snapshot: Recording['snapshot'], rules: CleanRules, replacements: Replacements, typesOf: (request: Request) => string[]) => {
  const { decisions, isDropped, isNameDropped, left } = rules
  const { storageOf, kindOf } = replacements
  const originals = createOriginals()
  /** The files that a reference to was emptied, such as the picture of an account. */
  const emptied = new Set<string>()
  const replaced: Findings['replaced'] = new Map()
  const choices: Findings['choices'] = new Map()
  const taken: Findings['taken'] = { resource: 0, reference: 0 }
  const routes: Findings['routes'] = { rewritten: 0, left: 0 }
  let pages = 0

  const clean = (body: unknown, own = false): unknown => cleanBody(withoutOmissions(body, isNameDropped), { isDropped, dropped: (what) => { taken[what]++ }, change: (given) => {
    const { resource, changes, choices: stay } = replaceValues(given, replacements)
    // The changes hold the originals, which only the sweep may have. The names of their fields are counted.
    originals.add(given, changes, kindOf(given.type) === 'user')
    for (const change of changes) {
      countChange(replaced, given, change, { own, invalid: losesForm(change, storageOf?.(given.type, change.field)) })
      for (const { type, id } of [given.relationships?.[change.field]?.data ?? []].flat()) if (type === 'file--file') emptied.add(id)
    }
    countChoices(choices, given, stay)
    return resource
  } })
  const page = (): void => { pages++ }
  const cleanRoute = (answer: Recorded): Recorded => {
    const before = taken.resource + taken.reference
    taken.reference += omissionsOf(answer.body).filter(isNameDropped).length
    const cleaned = clean(withoutTheme(answer, page)) as Recorded
    if (taken.resource + taken.reference > before) routes.rewritten++
    return cleaned
  }

  const isLeft = (type: string): boolean => decisions.get(type)?.action === 'drop'
  const withRequests = createRequestFilter(left)
  snapshot.revise((file, body) => {
    if (file.startsWith('access/')) return pruneAccess(body as Record<string, Access>, (type, id) => id === undefined ? isLeft(type) : isDropped({ type, id }))
    if (file === 'filters.json.gz') return prunedFilters(body as Record<string, unknown>, isLeft)
    if (file === 'recorded/routes.json.gz') {
      const all = Object.entries(body as Record<string, Recorded>)
      const stay = all.filter(([, answer]) => !isAboutDropped(answer.body, isDropped))
      routes.left = all.length - stay.length
      return Object.fromEntries(stay.map(([key, answer]) => [key, cleanRoute(answer)]))
    }
    // A route is rewritten, as the mock has to answer it. A request is evidence of what Drupal answered, so it goes.
    if (file === 'reads.json.gz') return withRequests(body as Request[], (request) => isAboutDropped(request.body, isDropped) || heldDropped(request.body, isDropped, rules.loses, typesOf(request)) || omissionsOf(request.body).some(isNameDropped) ? 'dropped' : undefined).map((request) => clean(withoutTheme(request, page)))
    const cleaned = clean(body, file.startsWith('resources/'))
    return Array.isArray(cleaned) && !cleaned.length ? undefined : cleaned
  })
  return { originals, emptied, done: { replaced, choices, taken, routes, pages } }
}

/** Puts the replacements in the place of the originals wherever they still are. It gives the resources as they are written, and the ones in the recorded routes. */
const sweepAll = ({ snapshot, options }: Recording, { left }: CleanRules, rules: SweepRules, judge: () => (request: Request) => Reason | undefined): { kept: Resource[], routed: Resource[] } => {
  const kept: Resource[] = []
  const routed: Resource[] = []
  snapshot.revise((file, body) => {
    // The requests come after every file of the dump, so what the sweep replaced there is known.
    const stay = file === 'reads.json.gz' ? createRequestFilter(left)(body as Request[], judge()) : body
    if (file === 'reads.json.gz' && !(stay as Request[]).length) return undefined
    const swept = sweepFile(file, stay, Object.values(options.languages), rules)
    if (file.startsWith('resources/')) eachResource(swept, (resource) => { kept.push(resource) })
    if (file === 'recorded/routes.json.gz') eachResource(swept, (resource) => { routed.push(resource) })
    return swept
  })
  return { kept, routed }
}

/**
 * The names by role of the kept accounts that a test can sign in as, which the anonymous one is not. One that kept its
 * own name is given by its id.
 */
const accountsByRole = (kept: Resource[], { kindOf, keyOf }: Replacements): Findings['accounts'] => {
  const roles = new Map<string, Set<string>>()
  for (const resource of kept.filter((found) => kindOf(found.type) === 'user' && keyOf(found) !== ANONYMOUS)) {
    const { attributes, relationships } = resource
    const made = `user-${keyOf(resource)}`
    const name = [attributes?.name, attributes?.display_name].includes(made) ? made : `the account ${keyOf(resource)}`
    const held = [relationships?.roles?.data ?? []].flat().map(({ id, meta }) => String(meta?.drupal_internal__target_id ?? id))
    for (const role of held.length ? held : ['no role that was read']) roles.set(role, (roles.get(role) ?? new Set()).add(name))
  }
  return new Map([...roles].sort(([a], [b]) => a < b ? -1 : 1).map(([role, names]) => [role, [...names]]))
}

/** Whether a reference leads to configuration, whose ids are names. A visitor reads little of it, so it is not worth a line. */
const isToConfig = ({ meta }: ResourceIdentifier): boolean => typeof meta?.drupal_internal__target_id === 'string' && !/^\d+$/.test(meta.drupal_internal__target_id)

/** How many resources of each type are kept, and how many references lead to one that is not. */
const countKept = (kept: Resource[]): Pick<Findings, 'kept' | 'outside'> => {
  const ids = new Map<string, Set<string>>()
  for (const { type, id } of kept) ids.set(type, (ids.get(type) ?? new Set()).add(id))
  const outside = new Map<string, Set<string>>()
  for (const { type, id: from, relationships } of kept) {
    for (const [field, { data }] of Object.entries(relationships ?? {})) {
      for (const target of [data ?? []].flat()) {
        if (target.id === 'missing' || target.id === 'virtual' || isToConfig(target) || ids.get(target.type)?.has(target.id)) continue
        outside.set(`${type}.${field}`, (outside.get(`${type}.${field}`) ?? new Set()).add(`${from} ${idOf(target)}`))
      }
    }
  }
  const sizes = (sets: Map<string, Set<string>>): Map<string, number> => new Map([...sets].map(([name, set]) => [name, set.size]))
  return { kept: sizes(ids), outside: sizes(outside) }
}

/**
 * Cleans every JSON body a snapshot holds.
 *
 * @param recording - The recording, once all but its files is read.
 * @param rules - What is dropped, and what the values are replaced by.
 * @returns What it did, the paths the files have now, and the ids of the ones that nothing refers to any more, as an
 *   account's picture. Those are not fetched. The ones that the cleaned content uses are given too, as they go first.
 */
export const cleanSnapshot = (recording: Recording, rules: CleanRules): CleanedFiles & { findings: Findings } => {
  const { policy, decisions, isConfig, isDropped } = rules
  const names = policy.files.hashNames ? nameFiles(recording, readAll(recording.snapshot)) : undefined
  const resources = readAll(recording.snapshot)
  decideRest(rules, resources)
  const kindOf: Replacements['kindOf'] = (type) => decisions.get(type)?.kind
  // One that was read and then dropped is still among these, and a text can name it as well.
  const accounts = [...rules.leftOut, ...resources.filter((resource) => kindOf(resource.type) === 'user' && isDropped(resource))]
  const replacements: Replacements = { policy, kindOf, keyOf: stableKeys([...resources, ...accounts], (type) => kindOf(type) === 'user'), storageOf: storageTypes(resources), isConfig }
  const { originals, emptied, done } = applyRules(recording.snapshot, rules, replacements, typesAsked(recording, relationsOf(resources)))
  // After the kept ones, so a name that two accounts have gets the made-up name of the one that is there.
  for (const account of accounts) originals.addLeftOut(account, replaceValues(account, replacements).changes)
  const sweeper = createSweeper(originals.sorted(vocabularyOf(resources, isConfig)), recording.publicPath)
  const sweeping: SweepRules = { sweeper, isConfig, keeps: (type, field, property) => configFieldRule(policy, type, field, property)?.action === 'keep' }
  // A visitor does not get these fields of an account, and an answer that goes by one still tells of it.
  const ofAccounts = policy.users.anonymise ? [...decisions.keys()].filter((type) => kindOf(type) === 'user').flatMap((type) => ['name', 'mail', 'init'].map((field) => `${type}.${field}`)) : []
  const ofFiles = names ? ['file--file.filename', 'file--file.uri'] : []
  const { kept, routed } = sweepAll(recording, rules, sweeping, () => requestJudge(recording, resources, isDropped, [...ofAccounts, ...ofFiles, ...done.replaced.keys(), ...Object.keys(sweeper.counts().hits.replaced)], sweeper))
  const findings: Findings = {
    ...done,
    ...countKept(kept),
    sweep: sweeper.counts(),
    accountsSearched: policy.users.anonymise ? new Set(accounts.map(idOf)).size : 0,
    requests: rules.left,
    unusedRules: unusedRules(policy, [...decisions.keys(), ...Object.values(recording.languages).flatMap(({ links }) => Object.keys(links))], resources),
    hasStorage: !!replacements.storageOf,
    personal: personalFields(kept, isConfig, (field) => done.replaced.has(field)),
    keptByRule: keptByRule(kept, sweeping.keeps),
    accounts: accountsByRole(kept, replacements),
    ...(names ? { fileNames: { files: names.count, unknown: countNotRecorded(recording.snapshot) } } : {}),
    mask: sweeper.mask,
  }
  return { findings, unusedFiles: unusedFiles(emptied, [...kept, ...routed]), usedFiles: filesInUse(recording.options, kept), pathOf: names?.pathOf ?? ((path) => path) }
}
