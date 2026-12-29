// What `diff` finds, as `--format json` prints it. docs/comparing.md documents each key, so a change here is one there.

import type { Manifest } from 'decoupled-drupal-mock'
import type { SnapshotBlock } from '../record/manifest.ts'

/** What something was in the old snapshot, and what it is in the new one. */
export interface Change<T = string> { from: T, to: T }

/** A recorded request that got another status. */
export interface StatusChange extends Change<number> { request: string }

/** The fields of a type that differ. A field's kinds are the JSON types of its values. */
export interface FieldChanges { added: string[], removed: string[], kinds: Record<string, Change<string[]>> }

/** A cache header the site sends another value of, or none. `public` is an answer that a cache may keep. */
export interface HeaderChange { answers: 'public' | 'private', header: string, from: string | null, to: string | null }

/** A key that every reference of some fields gained or lost in its meta. `everywhere` is that no other field has references in both snapshots. */
export interface ReferenceChange { key: string, change: 'gained' | 'lost', everywhere: boolean, /** By type. */ fields: Record<string, string[]> }

/** What changed in the shape of the API. An empty list or object is no change. */
export interface Shape {
  /** Whether anything here changed. */
  changed: boolean
  drupal: {
    core?: Change
    profile?: Change
    modules: { added: Record<string, string>, removed: Record<string, string>, updated: Record<string, Change> }
    /** The modules whose patches differ. */
    patches: string[]
  }
  languages: { added: string[], removed: string[], prefixes: Record<string, Change>, default?: Change }
  /**
   * The types of the index, by language. A language that one side lacks is under `languages` alone. `leftOut` has the ones
   * among those added or removed that the snapshot has in its index alone.
   */
  types: Record<string, { added: string[], removed: string[], moved: string[], leftOut: string[] }>
  /** The links of the index that a module added and that lead to no type, by language. */
  links: Record<string, { added: string[], removed: string[], changed: string[] }>
  /** By type. */
  fields: Record<string, FieldChanges>
  references: ReferenceChange[]
  /** The types a visitor reads by other rules, by language, and the ids of the accounts that do. */
  access: { visitor: Record<string, string[]>, accounts: string[] }
  /** The types that Drupal answers a filter on differently. */
  filters: { types: string[], hiddenFields: string[] }
  cache: HeaderChange[]
  /** The order the site detects a request's language in. */
  languageDetection?: Change<NonNullable<Manifest['negotiation']>>
  statuses: { routes: StatusChange[], requests: StatusChange[], writes: Array<Change<number[]> & { script: string }> }
}

/** Some entities of a type, with the label of each. A type that is limited has no labels for the ones that came or went. */
export interface Entities { count: number, labels?: string[] }

/** What changed among the resources of a type in one language. `from` and `to` are how many there are, or null where the side has no such type. */
export interface TypeChanges { type: string, language: string, from: number | null, to: number | null, added: Entities, removed: Entities, changed: Entities, /** How many resources differ in each field. */ fields: Record<string, number> }

/** What changed among recorded answers. */
export interface AnswerChanges {
  /** How many the new snapshot has. */
  total: number
  added: string[]
  removed: string[]
  /** The ones whose status follows the content, such as the lookup of a page. */
  statuses: StatusChange[]
  /** The ones with the same status and another body. */
  bodies: string[]
}

/** What changed in the content, with the shape as it is. */
export interface Content {
  resources: TypeChanges[]
  routes: AnswerChanges
  /** The types a visitor reads other resources of, by language, and the ids of the accounts that do. */
  access: { visitor: Record<string, string[]>, accounts: string[] }
  requests: AnswerChanges
  writes: { added: string[], removed: string[] }
}

/** The resources of a type in one language that have no attributes and no relationships, and that no UUID pairs. `from` and `to` are how many there are. */
export interface WithoutAttributes extends Change<number> { type: string, language: string }

/** One thing that the two snapshots were made with differently. `unknown` is a side that does not say how it was made. */
export type Unlike =
  | { what: 'unknown', from: 'recorded' | null, to: 'recorded' | null }
  | { what: 'policy' } & Change<Pick<SnapshotBlock['sanitize'], 'sanitized' | 'policy'>>
  | { what: 'access' } & Change<SnapshotBlock['access']>
  | { what: 'limits' } & Change<SnapshotBlock['limits']>
  | { what: 'files' } & Change<SnapshotBlock['files']>

export interface Findings {
  /** How the two were made differently. It is no change of the site. */
  unlike: Unlike[]
  /** The types that either snapshot has only some resources of. */
  limited: string[]
  /** What was not compared, as only one of the snapshots has it. */
  notCompared: string[]
  /** The resources that have nothing to compare, of the types that both snapshots have. */
  withoutAttributes: WithoutAttributes[]
  shape: Shape
  /** Left out with `--shape`. */
  content?: Content
}
