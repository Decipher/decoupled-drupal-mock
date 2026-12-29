// What `diff` finds, as `--format json` prints it. docs/comparing.md documents each key, so a change here is one there.

import type { Manifest } from 'decoupled-drupal-mock'

/** What something was in the old snapshot, and what it is in the new one. */
export interface Change<T = string> { from: T, to: T }

/** A recorded request that got another status. */
export interface StatusChange extends Change<number> { request: string }

/** The fields of a type that differ. A field's kinds are the JSON types of its values. */
export interface FieldChanges { added: string[], removed: string[], kinds: Record<string, Change<string[]>> }

/** A cache header the site sends another value of, or none. `public` is an answer that a cache may keep. */
export interface HeaderChange { answers: 'public' | 'private', header: string, from: string | null, to: string | null }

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
  /** The types of the index, by language. A language that one side lacks is under `languages` alone. */
  types: Record<string, { added: string[], removed: string[], moved: string[] }>
  /** By type. */
  fields: Record<string, FieldChanges>
  /** The types a visitor reads by other rules, by language, and the ids of the accounts that do. */
  access: { visitor: Record<string, string[]>, accounts: string[] }
  /** The types that Drupal answers a filter on differently. */
  filters: { types: string[], hiddenFields: string[] }
  cache: HeaderChange[]
  /** The order the site detects a request's language in. */
  languageDetection?: Change<NonNullable<Manifest['negotiation']>>
  statuses: { routes: StatusChange[], requests: StatusChange[], writes: Array<Change<number[]> & { script: string }> }
}

/** Some entities of a type, with the label of each. */
export interface Entities { count: number, labels: string[] }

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

export interface Findings {
  /** What was not compared, as only one of the snapshots has it. */
  notCompared: string[]
  shape: Shape
  /** Left out with `--shape`. */
  content?: Content
}
