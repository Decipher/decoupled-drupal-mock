// A finished snapshot as a folder: whether it is whole, and which recordings beside it are its own. The commands that
// work from a snapshot alone start here. It must not write a file, send a request or print.
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { gunzipSync } from 'node:zlib'
import type { Manifest } from 'decoupled-drupal-mock'
import { ConfigError } from '../exit.ts'
import type { Made } from '../record/manifest.ts'
import { hasAddress, hasTelephone } from '../sanitize/looks.ts'

/** What a command does with a snapshot, for the message that says it did not. */
type Done = 'checked' | 'compared' | 'packed' | 'replayed'

/** A snapshot that has every file its manifest lists. */
export interface Finished {
  folder: string
  manifest: Partial<Manifest> & Made
  /** Every file in the folder, by its path there. */
  files: string[]
}

/** A name of a file as it is printed. The name of a public file can be a person's. */
export const labelOf = (file: string): string => {
  if (file.startsWith('files/')) return 'files'
  if (hasAddress(file.replaceAll('%40', '@'))) return 'a file with an address in its name'
  return hasTelephone(file) ? 'a file with a telephone number in its name' : file
}

/** Reads a part of the snapshot. An error of Node's would have the text of a file or its path, and each can have a personal value. */
export const readable = <T>(name: string, done: Done, read: () => T): T => {
  try {
    return read()
  } catch {
    throw new ConfigError(`${labelOf(name)} cannot be read, so the snapshot was not ${done}. Record it again, or get another copy.`)
  }
}

/** Reads a JSON file of the snapshot. */
export const readBody = (path: string, name: string, done: Done): unknown => readable(name, done, () => {
  const bytes = readFileSync(path)
  return JSON.parse((path.endsWith('.gz') ? gunzipSync(bytes) : bytes).toString('utf8')) as unknown
})

/** Every file below a folder, by its path there. A link counts as what it leads to. */
const filesIn = (folder: string, done: Done): string[] => readable('a folder of the snapshot', done, () => readdirSync(folder, { recursive: true, withFileTypes: true }))
  .filter((entry) => !entry.isDirectory()).map((entry) => relative(folder, join(entry.parentPath, entry.name)).split(sep).join('/')).sort()

/**
 * Opens a finished snapshot.
 *
 * @param path - The folder of the snapshot, as it was given.
 * @param done - What the command does with it.
 * @throws {ConfigError} When the folder holds no whole snapshot.
 */
export const openSnapshot = (path: string, done: Done): Finished => {
  const folder = resolve(path)
  if (!existsSync(join(folder, 'manifest.json'))) throw new ConfigError(`${path} has no manifest.json, so it is no finished snapshot.`)
  const manifest = Object(readBody(join(folder, 'manifest.json'), 'manifest.json', done)) as Finished['manifest']
  const files = filesIn(folder, done)
  // A link that leads nowhere is in the folder by its name, and `existsSync` follows it.
  const missing = Object.keys(manifest.files ?? {}).filter((file) => !files.includes(file) || !existsSync(join(folder, file))).length
  if (missing) throw new ConfigError(`${path} lacks ${missing} of the files its manifest lists, so it is no whole snapshot. Get another copy.`)
  return { folder, manifest, files }
}

/** One file of the recorded requests that a manifest lists. */
export interface Recording {
  file: string
  /** Where it is, when it was found. */
  path?: string
  /** The folders that each have it, when there is more than one to choose from. */
  several: string[]
}

/** Whether a file is the one the manifest lists. What cannot be read is not. */
const isListed = (path: string, hash: string): boolean => {
  try {
    return createHash('sha256').update(readFileSync(path)).digest('hex') === hash
  } catch {
    return false
  }
}

/** What is in a folder, or nothing when it cannot be read. */
const entriesOf = (folder: string) => {
  try {
    return readdirSync(folder, { withFileTypes: true })
  } catch {
    return []
  }
}

/** The folders in `parent` that have the file themselves. An entry that is a link is neither a folder nor a file here. */
const foldersWith = (parent: string, file: string, hash: string, besides: string[]): string[] => entriesOf(parent)
  .filter((entry) => entry.isDirectory() && !besides.includes(entry.name)).map(({ name }) => name).sort()
  .filter((name) => entriesOf(join(parent, name)).some((entry) => entry.name === file && entry.isFile()) && isListed(join(parent, name, file), hash))

/**
 * The recorded requests of a snapshot. They are in `<snapshot>.oracle`, in `oracle` beside it, or in another folder
 * there, as `oracleOut` can give theirs any name. Any of these can belong to another snapshot, so each file has to be
 * the one the manifest lists. The other folders are looked in last, and not below their first level.
 */
export const recordingsOf = (folder: string, { oracle = {} }: Partial<Manifest>): Recording[] => Object.entries(oracle).map(([file, hash]) => {
  // The manifest can be anybody's, and a path in it would lead out of these folders.
  if (basename(file) !== file) return { file, several: [] }
  const parent = dirname(folder)
  const places = [`${basename(folder)}.oracle`, 'oracle']
  const fixed = places.find((name) => isListed(join(parent, name, file), hash))
  const found = fixed ? [fixed] : foldersWith(parent, file, hash, [basename(folder), ...places])
  return found.length === 1 ? { file, path: join(parent, found[0]!, file), several: [] } : { file, several: found }
})

/** Why each of the recorded requests that has no path was not found, for the message of a command. */
export const whyAbsent = (folder: string, recordings: Recording[]): string[] => recordings.filter(({ path }) => !path).map(({ file, several }) => several.length
  ? `More than one folder next to the snapshot has its ${labelOf(file)}, so none was taken: ${several.map(labelOf).join(', ')}. Rename the one to use to \`${basename(folder)}.oracle\`.`
  : `No ${labelOf(file)} with the hash its manifest lists is in \`${basename(folder)}.oracle\`, in \`oracle\` or in another folder next to the snapshot.`)
