// Compares two finished snapshots. What changed in the shape of the API is kept apart from what changed in its content:
// an editor's work must not look like an update's. It must not write a file, send a request or print.
import type { Document, HiddenFields, Recorded, Resource, TypeFilters } from 'decoupled-drupal-mock'
import type { RecordedWrite } from 'decoupled-drupal-mock/recorded-writes'
import { compareTypes, knownOf } from './access.ts'
import type { Entry, Known } from './access.ts'
import { compareMaking, limitedTypes } from './alike.ts'
import { byRequest, compareAnswers, compareWrites } from './answers.ts'
import type { RecordedRead } from './answers.ts'
import type { Content, Findings, Shape, WithoutAttributes } from './findings.ts'
import { compareReferenceMeta } from './reference-meta.ts'
import type { ReferenceMeta } from './reference-meta.ts'
import { compareEntities, fieldComparer, pairOf, withoutAttributes } from './resources.ts'
import { both, openSides, same } from './sides.ts'
import type { Side, Sides } from './sides.ts'
import { compareCache, compareDetection, compareDrupal, compareIndex, compareLanguages, profileIsUnknown } from './site.ts'

/** What a part of the comparison found. */
interface Part<S, C = undefined> { shape: S, content: C }

/** The same, with what only one snapshot has a record of. */
interface LackingPart<S, C = undefined> extends Part<S, C> { lacks: string[] }

/** Whether exactly one side has something, so there is nothing to hold it against. A first build has no other side. */
const oneSided = ({ first }: Sides, a: unknown, b: unknown): boolean => !first && (a === undefined) !== (b === undefined)

/** The access of each language, once its resources were read for `known`. */
const compareAccess = (sides: Sides, known: Map<string, Known>): Part<Shape['access'], Content['access']> => {
  const rules: Record<string, string[]> = {}
  const resources: Record<string, string[]> = {}
  for (const langcode of sides.languages) {
    if (![sides.before, sides.after].every(({ languages }) => langcode in (languages ?? {}))) continue
    // The recorder writes no file where a visitor reads everything.
    const [from = {}, to = {}] = sides.pair<Record<string, Entry>>(`access/${langcode}.json.gz`)
    const found = compareTypes(from, to, (type) => known.get(`${langcode} ${type}`))
    if (found.rules.length) rules[langcode] = found.rules
    if (found.resources.length) resources[langcode] = found.resources
  }
  const [before = {}, after = {}] = sides.pair<Record<string, Record<string, Record<string, Entry>>>>('accounts.json.gz')
  const changed = both(Object.keys(before), Object.keys(after)).filter((id) => !same(before[id], after[id]))
  const isRule = (id: string): boolean => !!before[id] && !!after[id] && both(Object.keys(before[id]), Object.keys(after[id]))
    .some((langcode) => compareTypes(before[id]![langcode] ?? {}, after[id]![langcode] ?? {}, (type) => known.get(`${langcode} ${type}`)).rules.length)
  const accounts = changed.filter(isRule)
  return { shape: { visitor: rules, accounts }, content: { visitor: resources, accounts: changed.filter((id) => !accounts.includes(id)) } }
}

/** The resources of each type, then what each reader may read of them. */
const compareResources = (sides: Sides, limited: string[], leftOut: ReferenceMeta['leftOut']): Part<Pick<Shape, 'fields' | 'access'>, Pick<Content, 'resources' | 'access'>> & { bare: WithoutAttributes[] } => {
  const fields = fieldComparer()
  const resources: Content['resources'] = []
  const bare: WithoutAttributes[] = []
  const known = new Map<string, Known>()
  for (const langcode of sides.languages) {
    const access = sides.pair<Record<string, Entry>>(`access/${langcode}.json.gz`)
    for (const type of sides.types(langcode)) {
      const pair = pairOf(type, langcode, ...sides.pair<Resource[]>(`resources/${langcode}/${type}.json.gz`))
      const phantoms = access.map((entries) => new Set(entries?.[type]?.phantom)) as [Set<string>, Set<string>]
      fields.add(pair, (side, id) => !phantoms[side].has(id))
      const found = compareEntities(pair, limited.includes(type), sides.isShared, leftOut)
      if (found) resources.push(found)
      const unnamed = withoutAttributes(pair)
      if (unnamed) bare.push(unnamed)
      if (pair.from && pair.to) known.set(`${langcode} ${type}`, knownOf(pair, phantoms))
    }
  }
  const access = compareAccess(sides, known)
  return { shape: { fields: fields.changes(), access: access.shape }, content: { resources, access: access.content }, bare }
}

/** The names in both of two records whose values differ. A type that is new or gone is under the types of the index. */
const changedIn = (from: Record<string, unknown> = {}, to: Record<string, unknown> = {}): string[] => Object.keys(from).filter((name) => name in to && !same(from[name], to[name])).sort()

/** The types that the index of each side has, in any language. */
const indexedIn = (sides: Sides): (type: string) => boolean => {
  const documents = sides.languages.map((langcode) => sides.pair<Document>(`index/${langcode}.json`))
  const [from, to] = [0, 1].map((side) => new Set(documents.flatMap((pair) => Object.keys(pair[side]?.links ?? {})))) as [Set<string>, Set<string>]
  return (type) => from.has(type) && to.has(type)
}

/** The types that only one of two records has. When there is no other record at all, that is said once for all types. */
const onlyInOne = (from: Record<string, unknown> | undefined, to: Record<string, unknown> | undefined): string[] => from && to ? both(Object.keys(from), Object.keys(to)).filter((type) => !Object.hasOwn(from, type) || !Object.hasOwn(to, type)) : []

const compareFilters = (sides: Sides): LackingPart<Shape['filters']> => {
  // Every other key of the file is a type.
  const parts = sides.pair<Record<string, TypeFilters> & { hiddenFields?: HiddenFields }>('filters.json.gz').map((file) => {
    const { hiddenFields: hidden, ...types } = file ?? {}
    return { types: file && types, hidden: hidden as HiddenFields | undefined }
  })
  const [from, to] = parts as [typeof parts[0], typeof parts[0]]
  const isIndexed = indexedIn(sides)
  return {
    shape: { types: changedIn(from.types, to.types), hiddenFields: changedIn(from.hidden, to.hidden) },
    content: undefined,
    lacks: [
      ...(oneSided(sides, from.types, to.types) ? ['filter paths'] : []),
      ...onlyInOne(from.types, to.types).filter(isIndexed).map((type) => `filter paths of ${type}`),
      ...(oneSided(sides, from.hidden, to.hidden) ? ['filters on fields that a reader cannot see'] : []),
      ...onlyInOne(from.hidden, to.hidden).filter(isIndexed).map((type) => `filters on fields of ${type} that a reader cannot see`),
    ],
  }
}

/** What an editor changes that gives a page another status, besides adding or removing it. */
const PAGE_FIELDS = ['status', 'moderation_state', 'path']

/** Whether any page may have come or gone, for a visitor or for everyone. */
const isMoved = (resources: Content['resources'], bare: WithoutAttributes[]): boolean => bare.some(({ from, to }) => from !== to) || resources.some(({ added, removed, fields }) => added.count || removed.count || PAGE_FIELDS.some((field) => fields[field]))

const compareRecordings = (sides: Sides, moved: boolean, leftOut: ReferenceMeta['leftOut']): LackingPart<Shape['statuses'], Pick<Content, 'routes' | 'requests' | 'writes'>> => {
  const routes = compareAnswers(...sides.pair<Record<string, Recorded>>('recorded/routes.json.gz'), leftOut, moved)
  const reads = sides.recording<RecordedRead[]>('reads.json.gz')
  const scripts = sides.recording<RecordedWrite[]>('writes.json.gz')
  const requests = compareAnswers(byRequest(reads?.[0]), byRequest(reads?.[1]), leftOut)
  const writes = compareWrites(...(scripts ?? []))
  return {
    shape: { routes: routes.shape, requests: requests.shape, writes: writes.shape },
    content: { routes: routes.content, requests: requests.content, writes: writes.content },
    lacks: [...(reads ? [] : ['recorded requests']), ...(scripts ? [] : ['write scripts'])],
  }
}

/** What one manifest alone says of the site's answers. */
const manifestLacks = (sides: Sides): string[] => [
  ...(oneSided(sides, sides.before.cache, sides.after.cache) ? ['the cache headers'] : []),
  ...(oneSided(sides, sides.before.negotiation, sides.after.negotiation) ? ['the order the site detects its language in'] : []),
]

/** Whether there is anything in a part of the findings. */
const holds = (value: unknown): boolean => Array.isArray(value) ? value.length > 0 : typeof value === 'object' && value !== null ? Object.values(value).some(holds) : value !== undefined

/**
 * Compares two snapshots.
 *
 * @param from - The old one.
 * @param to - The new one.
 */
export const compareSnapshots = (from: Side, to: Side): Findings & Required<Pick<Findings, 'content'>> => {
  const sides = openSides(from, to)
  const limited = limitedTypes(sides)
  const references = compareReferenceMeta(sides.resources(0), sides.resources(1))
  const resources = compareResources(sides, limited, references.leftOut)
  const filters = compareFilters(sides)
  const recordings = compareRecordings(sides, isMoved(resources.content.resources, resources.bare), references.leftOut)
  const shape = { drupal: compareDrupal(sides), languages: compareLanguages(sides), types: compareIndex(sides), ...resources.shape, references: references.changes, filters: filters.shape, cache: compareCache(sides), ...compareDetection(sides), statuses: recordings.shape }
  return {
    unlike: compareMaking(sides),
    limited,
    notCompared: [...(!sides.first && profileIsUnknown(sides) ? ['the install profile'] : []), ...filters.lacks, ...manifestLacks(sides), ...recordings.lacks],
    withoutAttributes: resources.bare,
    shape: { changed: holds(shape), ...shape },
    content: { ...resources.content, ...recordings.content },
  }
}
