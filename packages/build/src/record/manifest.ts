/** The last file of a recording: the manifest, which names every other one. It decides nothing that is recorded. */

import type { Manifest } from 'decoupled-drupal-mock'
import { DUMP_FORMAT, omitsQuietly } from 'decoupled-drupal-mock'
import { NEVER_READ } from '../sanitize/defaults.ts'
import { matches } from '../sanitize/names.ts'
import type { Action, PartsKept, Policy, UsersKept } from '../sanitize/policy.ts'
import { policyHash } from '../sanitize/policy-hash.ts'
import type { Profile } from '../sanitize/report.ts'
import { tool } from '../version.ts'
import type { RecordContext } from './context.ts'
import { limitedTypesOf } from './limits.ts'
import type { TypeLimit } from './limits.ts'
import type { FilesConfig, FilesMode } from './public-files.ts'
import { typesOf } from './report.ts'

/**
 * What only the site's own drush tells for sure: whether `jsonapi.debug` is on, the data of configuration that JSON:API
 * gives to nobody, and the order the site detects its language in. The engine falls back as it does for an older dump.
 */
export type Lack = 'jsonapiDebug' | 'phantomConfig' | 'languageDetection'

/** The limit of a type that has more resources than the snapshot. A type that the limit left whole has none. */
export type LimitBlock = TypeLimit & {
  /** Set where the site did not sort the type by its creation time, so its first resources were read. */
  order?: 'first'
  /** How many resources of it the snapshot has. */
  kept: number
  /** How many the reader got a list of, where that is known. */
  of?: number
}

/** How a snapshot was made. It names the types of the site, and must hold no host, credential or value of it. */
export interface SnapshotBlock {
  /** The package that made it. */
  tool: { name: string, version: string }
  /** Who the site was read as. */
  access: 'visitor' | 'administrator'
  readOnly: true
  sanitize: {
    sanitized: boolean
    profile: Profile
    /** The hash of the rules, from `policyHash`. */
    policy: string
    /** The setting for unpublished content, with the alternatives that the config adds. It is `kept` where nothing is sanitized, as there is no rule then. */
    unpublished: Policy['unpublished'] | 'kept'
    /** The setting for unpublished nodes where another module decides who reads a node. */
    unpublishedWithNodeAccess?: PartsKept
    /** Which accounts are kept. */
    users: UsersKept
    /** Set when a sanitized snapshot has the real names and addresses of its accounts. */
    anonymise?: false
    /** Set when a sanitized snapshot has the real names of its public files. */
    hashNames?: false
    /** Set when the parts of content that nothing refers to were left out, or those at another revision. */
    unreferenced?: 'drop'
    unreferencedRevisions?: 'drop'
    /** The action of each type of the site. */
    types: Record<string, Action>
  }
  /** What it has of the public files: their bytes, a placeholder for each, or nothing. */
  files: FilesMode
  /**
   * The limits it was made with. The ones of the files are under `files`, when the config set one and the mode has a use
   * for it. Every other key is a type that has more resources than the snapshot.
   */
  limits: { files?: Pick<FilesConfig, 'maxFileBytes' | 'maxTotalBytes'> } & { [type: string]: LimitBlock | Pick<FilesConfig, 'maxFileBytes' | 'maxTotalBytes'> }
  /** What the snapshot lacks because of how the site was read. */
  lacks: Lack[]
}

/** What a manifest has beside what the engine reads. A preset's has nothing. */
export interface Made { snapshot?: SnapshotBlock, drupal?: Manifest['drupal'] }

const byName = <T>(entries: Array<[string, T]>): Record<string, T> => Object.fromEntries(entries.sort(([a], [b]) => a < b ? -1 : 1))

/** What became of the types where no rule was used: all is kept but what no recording reads and what the config skips. */
const unsanitizedTypes = ({ languages, options }: RecordContext): SnapshotBlock['sanitize']['types'] => {
  const left = [...NEVER_READ, ...options.skipTypes ?? []]
  const types = new Set(Object.values(languages).flatMap(({ links }) => Object.keys(links)))
  return byName([...types].map((type) => [type, left.some((pattern) => matches(pattern, type)) ? 'drop' : 'keep']))
}

const sanitizeOf = (context: RecordContext): SnapshotBlock['sanitize'] => {
  const { sanitizer, findings } = context
  if (!sanitizer || !findings) return { sanitized: false, profile: 'off', policy: policyHash(undefined), unpublished: 'kept', users: 'all', types: unsanitizedTypes(context) }
  const { policy, drops } = sanitizer.decided()
  return {
    sanitized: true,
    profile: 'default',
    policy: policyHash(policy),
    unpublished: policy.unpublished,
    unpublishedWithNodeAccess: policy.unpublishedWithNodeAccess,
    users: policy.users.keep,
    ...(policy.users.anonymise ? {} : { anonymise: false }),
    ...(policy.files.hashNames ? {} : { hashNames: false }),
    ...(policy.unreferenced === 'drop' ? { unreferenced: 'drop' } : {}),
    ...(policy.unreferencedRevisions === 'drop' ? { unreferencedRevisions: 'drop' } : {}),
    types: byName(typesOf(context, policy, drops, findings).map(({ type, action }) => [type, action])),
  }
}

/** What was not learned. A site that names what it omits has `jsonapi.debug` on, or is of a release that always does. */
const lacksOf = ({ options, omissions }: RecordContext): Lack[] => [
  ...(options.drupal.jsonapiDebug || omissions?.named() ? [] : ['jsonapiDebug' as const]),
  ...(options.phantomData ? [] : ['phantomConfig' as const]),
  ...(options.negotiation ? [] : ['languageDetection' as const]),
]

const modeOf = ({ options: { files } }: RecordContext): FilesMode => files?.mode ?? 'bundle'

/** The limits of the files, which only bundling goes by, and those of the types that have more. */
const limitsOf = (context: RecordContext): SnapshotBlock['limits'] => {
  const { mode: _mode, ...limits } = context.options.files ?? {}
  return {
    ...(modeOf(context) === 'bundle' && Object.keys(limits).length ? { files: limits } : {}),
    ...Object.fromEntries(limitedTypesOf(context).map(({ type, limit, ...rest }) => [type, { ...limit, ...rest }])),
  }
}

/**
 * Tells how the `record` command made a snapshot.
 *
 * @param context - The recording, once it holds all it will.
 */
export const madeBy = (context: RecordContext): Made => ({
  ...(context.omissions?.named() && omitsQuietly(context.options.drupal.core) ? { drupal: { ...context.options.drupal, jsonapiDebug: true } } : {}),
  snapshot: {
    tool: tool(),
    access: context.hasToken ? 'administrator' : 'visitor',
    readOnly: true,
    sanitize: sanitizeOf(context),
    files: modeOf(context),
    limits: limitsOf(context),
    lacks: lacksOf(context),
  },
})

/**
 * Writes the manifest, which makes what was recorded a finished build.
 *
 * @param context - The recording, once it holds all it will.
 * @param made - What the command adds.
 * @returns The manifest.
 */
export const finish = ({ options, origin, cache, snapshot }: RecordContext, made: Made = {}): Manifest => {
  return snapshot.finish(({ files, oracleFiles }): Manifest & Made => ({
    preset: options.preset,
    format: DUMP_FORMAT,
    drupal: options.drupal,
    built: new Date().toISOString(),
    origin,
    languages: options.languages,
    defaultLanguage: options.defaultLanguage,
    ...(options.negotiation ? { negotiation: options.negotiation } : {}),
    files,
    ...(cache ? { cache } : {}),
    ...(Object.keys(oracleFiles).length ? { oracle: oracleFiles } : {}),
    ...made,
  }))
}
