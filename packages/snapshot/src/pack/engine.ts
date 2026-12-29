// Which engine a packed snapshot asks for. It reads the access records of the snapshot, and no other file.
import { join } from 'node:path'
import { readBody } from '../compare/folder.ts'
import type { Finished } from '../compare/folder.ts'
import { engineRange } from '../version.ts'

/**
 * The first release of the engine that holds an account to the `unpublished` rules of an access record. No release does
 * yet, so this is the one after the engine beside this code. The owner of the engine raises or removes it with the change
 * that applies the rules.
 */
export const READS_RULES_FROM = '1.0.0-alpha.8'

/** The parts of a version in the order they are compared. A release comes after its prereleases. */
const partsOf = (version: string): Array<string | number> => {
  const [numbers, ...labels] = version.split('-')
  const read = (part: string): string | number => /^\d+$/.test(part) ? Number(part) : part
  return [...numbers!.split('.').map(read), ...(labels.length ? [0, ...labels.join('-').split('.').map(read)] : [1])]
}

const isLater = (version: string, than: string): boolean => {
  const [a, b] = [partsOf(version), partsOf(than)]
  const at = a.findIndex((part, index) => part !== b[index])
  const [ours, other] = [a[at], b[at]]
  if (ours === undefined || other === undefined) return a.length > b.length
  // A number comes before a word, as in semver.
  return typeof ours === typeof other ? ours > other : typeof ours === 'string'
}

/**
 * A range that starts no earlier than a version.
 *
 * @param range - The range, as `^1.0.0`.
 * @param needed - The version.
 */
export const rangeFrom = (range: string, needed: string): string => isLater(needed, range.slice(1)) ? `^${needed}` : range

/** Whether a snapshot has rules for who reads what is unpublished, in the access record of any language. */
export const hasReadingRules = ({ folder, manifest }: Finished): boolean => Object.keys(manifest.files ?? {})
  .filter((file) => /^access\/[^/]+\.json(\.gz)?$/.test(file))
  .some((file) => Object.values(Object(readBody(join(folder, file), file, 'packed')) as Record<string, unknown>).some((access) => Object.hasOwn(Object(access) as object, 'unpublished')))

/** The range of engines that answer from a snapshot as its site did. */
export const engineFor = (hasRules: boolean): string => hasRules ? rangeFrom(engineRange(), READS_RULES_FROM) : engineRange()
