// The two snapshots of a comparison, with the old one read in the terms of the new. It must not write a file or print.
import { readdirSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import type { Manifest, Resource } from 'decoupled-drupal-mock'
import type { Made } from '../record/manifest.ts'
import { alignmentOf, read } from './align.ts'
import type { Alignment } from './align.ts'

/** One snapshot of the two. */
export interface Side {
  folder: string
  /** Nothing where there is no snapshot, as before the first build of a preset. */
  manifest: (Partial<Manifest> & Made) | undefined
  /** The path of each recording, by its name. One that the manifest lists and that is not there has none. */
  recordings: Record<string, string | undefined>
}

/** Both snapshots, read a file at a time. A file that a side lacks is undefined. */
export interface Sides {
  before: Partial<Manifest> & Made
  after: Partial<Manifest> & Made
  /** Whether there is an old snapshot at all. */
  first: boolean
  pair: <T>(file: string) => [T | undefined, T | undefined]
  /** The same for a recording beside the snapshots. It gives nothing when a side lists one that is not there. */
  recording: <T>(file: string) => [T | undefined, T | undefined] | undefined
  /** The languages of both, sorted. */
  languages: string[]
  /** The types either side has resources of, sorted. */
  types: (langcode: string) => string[]
  /** Every resource of a side with its own UUIDs, read a file at a time. */
  resources: (side: 0 | 1) => Iterable<Resource>
  isShared: Alignment['isShared']
}

const listed = (...path: string[]): string[] => {
  try {
    return readdirSync(join(...path))
  } catch {
    return []
  }
}

const EXTENSION = '.json.gz'

/** The sorted names of two sets, each once. */
export const both = (a: Iterable<string>, b: Iterable<string>): string[] => [...new Set([...a, ...b])].sort()

/**
 * Opens both sides. The UUIDs and install times of the old one become those of the new one where they name the same
 * entity, as every install makes them afresh.
 *
 * @param from - The old snapshot.
 * @param to - The new one.
 */
export const openSides = (from: Side, to: Side): Sides => {
  const { align, isShared } = alignmentOf(to.folder, from.folder, true)
  const old = <T>(dir: string, file: string): T | undefined => {
    const value = read<T>(dir, file)
    return value === undefined ? undefined : align(value) as T
  }
  const [before, after] = [from.manifest ?? {}, to.manifest ?? {}]
  const folders = [from.folder, to.folder] as const
  const filesOf = (folder: string, langcode: string): string[] => listed(folder, 'resources', langcode).filter((file) => file.endsWith(EXTENSION))
  return {
    before,
    after,
    isShared,
    first: !from.manifest,
    pair: <T>(file: string) => [old<T>(folders[0], file), read<T>(folders[1], file)],
    recording: <T>(file: string) => {
      if ([from, to].some(({ recordings }) => file in recordings && !recordings[file])) return undefined
      const [a, b] = [from.recordings[file], to.recordings[file]]
      return [a === undefined ? undefined : old<T>(dirname(a), basename(a)), b === undefined ? undefined : read<T>(dirname(b), basename(b))]
    },
    languages: both([...Object.keys(before.languages ?? {}), ...listed(folders[0], 'resources')], [...Object.keys(after.languages ?? {}), ...listed(folders[1], 'resources')]),
    resources: function* (side) {
      for (const langcode of listed(folders[side], 'resources')) for (const file of filesOf(folders[side], langcode)) yield* read<Resource[]>(folders[side], `resources/${langcode}/${file}`) ?? []
    },
    types: (langcode) => both(...folders.map((folder) => filesOf(folder, langcode).map((file) => file.slice(0, -EXTENSION.length))) as [string[], string[]]),
  }
}

const isObject = (value: unknown): value is object => typeof value === 'object' && value !== null

/** Whether two values of JSON are the same. The order of keys says nothing, and that of a list does. A key without a value is none. */
export const same = (a: unknown, b: unknown): boolean => {
  if (!isObject(a) || !isObject(b)) return a === b
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, at) => same(item, b[at]))
  const [from, to] = [a, b].map((object) => new Map<string, unknown>(Object.entries(object))) as [Map<string, unknown>, Map<string, unknown>]
  return [...new Set([...from.keys(), ...to.keys()])].every((key) => same(from.get(key), to.get(key)))
}
