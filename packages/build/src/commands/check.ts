// The `check` command: looks for what is personal or secret in a finished snapshot. It works from the files alone, so
// whoever is given a snapshot can run it. It must not send a request or write a file, or print a value it finds.
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { gunzipSync } from 'node:zlib'
import type { Manifest } from 'decoupled-drupal-mock'
import type { Made } from '../record/manifest.ts'
import { ConfigError, StrictError } from '../exit.ts'
import { hasAddress, hasTelephone } from '../sanitize/looks.ts'
import { sanitizedWith } from '../sanitize/report.ts'
import { findShapes, SHAPES, textHasAddress } from '../sanitize/shapes.ts'
import type { Shape } from '../sanitize/shapes.ts'
import type { CommandIo } from './shared.ts'

/** How many values of each shape were found, by the file and the place in it. */
type Counts = Record<Shape, Map<string, number>>

/** A name of a file as it is printed. The name of a public file can be a person's. */
const labelOf = (file: string): string => {
  if (file.startsWith('files/')) return 'files'
  if (hasAddress(file.replaceAll('%40', '@'))) return 'a file with an address in its name'
  return hasTelephone(file) ? 'a file with a telephone number in its name' : file
}

/** Reads a part of the snapshot. An error of Node's would have the text of a file or its path, and each can have a personal value. */
const readable = <T>(name: string, read: () => T): T => {
  try {
    return read()
  } catch {
    throw new ConfigError(`${labelOf(name)} cannot be read, so the snapshot was not checked. Record it again, or get another copy.`)
  }
}

/** Reads a JSON file of the snapshot. */
const readBody = (path: string, name: string): unknown => readable(name, () => {
  const bytes = readFileSync(path)
  return JSON.parse((path.endsWith('.gz') ? gunzipSync(bytes) : bytes).toString('utf8')) as unknown
})

/** Every file below a folder, by its path there. A link counts as what it leads to. */
const filesIn = (folder: string): string[] => readable('a folder of the snapshot', () => readdirSync(folder, { recursive: true, withFileTypes: true }))
  .filter((entry) => !entry.isDirectory()).map((entry) => relative(folder, join(entry.parentPath, entry.name)).split(sep).join('/')).sort()

/** Whether a file is the one the manifest lists. What cannot be read is not. */
const isListed = (path: string, hash: string): boolean => {
  try {
    return createHash('sha256').update(readFileSync(path)).digest('hex') === hash
  } catch {
    return false
  }
}

/**
 * The recorded requests beside a snapshot, by their name. A folder of that name can belong to another snapshot, so each
 * file has to be the one the manifest lists.
 */
const recordingsOf = (folder: string, { oracle = {} }: Partial<Manifest>): Array<[string, string | undefined]> => Object.entries(oracle).map(([file, hash]) =>
  [file, [`${folder}.oracle`, join(dirname(folder), 'oracle')].map((beside) => join(beside, file)).find((path) => isListed(path, hash))])

/**
 * Runs `check <snapshot>`.
 *
 * @param path - The folder of the snapshot.
 * @param io - Where lines are printed.
 * @param strict - Whether to fail when something is found.
 * @throws {ConfigError} When the folder holds no whole snapshot.
 * @throws {StrictError} When something is found and `strict` is set.
 */
export const checkCommand = (path: string, io: Pick<CommandIo, 'stdout' | 'stderr'>, strict: boolean): void => {
  const folder = resolve(path)
  if (!existsSync(join(folder, 'manifest.json'))) throw new ConfigError(`${path} has no manifest.json, so it is no finished snapshot.`)
  const manifest = Object(readBody(join(folder, 'manifest.json'), 'manifest.json')) as Partial<Manifest> & Made
  const files = filesIn(folder)
  const missing = Object.keys(manifest.files ?? {}).filter((file) => !files.includes(file)).length
  if (missing) throw new ConfigError(`${path} lacks ${missing} of the files its manifest lists, so it is no whole snapshot. Get another copy.`)

  const counts: Counts = { address: new Map(), secret: new Map(), telephone: new Map(), ip: new Map() }
  const hit = (file: string) => (shape: Shape, place: string): void => {
    const name = [labelOf(file), place].filter(Boolean).join(' ')
    counts[shape].set(name, (counts[shape].get(name) ?? 0) + 1)
  }
  const prefixes = Object.values(manifest.languages ?? {})
  let unread = 0
  for (const file of files) {
    if (hasAddress(file)) hit(file)('address', 'in a name')
    if (!file.startsWith('files/') && /\.json(\.gz)?$/.test(file)) findShapes(file, readBody(join(folder, file), file), prefixes, hit(file))
    else {
      const found = textHasAddress(readable(file, () => readFileSync(join(folder, file))))
      if (found) hit(file)('address', '')
      if (found === undefined) unread++
    }
  }
  const recordings = recordingsOf(folder, manifest)
  for (const [file, found] of recordings) if (found) findShapes(file, readBody(found, file), prefixes, hit(file))

  if (manifest.snapshot?.sanitize?.sanitized === false) io.stdout('This snapshot was recorded with sanitizing off, so it is a full copy of what its reader could read.')
  if (manifest.snapshot?.sanitize?.sanitized) io.stdout(`This snapshot was ${sanitizedWith(manifest.snapshot.sanitize.profile)}.`)
  io.stdout(`Files checked: ${files.length - unread + recordings.filter(([, found]) => found).length}`)
  if (unread) io.stdout(`Files with no text in them, such as pictures, which this cannot check: ${unread}`)
  const absent = recordings.filter(([, found]) => !found).map(([file]) => file)
  if (absent.length) io.stderr(`Not checked, as they are not beside the snapshot: ${absent.map(labelOf).join(', ')}`)
  const found = (Object.keys(SHAPES) as Shape[]).map((shape) => [shape, [...counts[shape]], [...counts[shape].values()].reduce((sum, count) => sum + count, 0)] as const).filter(([,, total]) => total)
  for (const [shape, places, total] of found) for (const line of [`${SHAPES[shape]}: ${total}`, ...places.map(([place, count]) => `  ${place}: ${count}`)]) io.stdout(line)
  io.stdout(`${found.length ? 'Look at each of these before you share the snapshot.' : 'Nothing was found that looks personal or secret.'} A check goes by the shape of a value and the name of its key, and cannot tell what a text means.`)
  if (strict && found.length) throw new StrictError(`${found.reduce((sum, [,, total]) => sum + total, 0)} values look personal or secret, and \`--strict\` was given.`)
}
