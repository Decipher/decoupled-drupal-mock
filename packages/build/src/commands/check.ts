// The `check` command: looks for what is personal or secret in a finished snapshot. It works from the files alone, so
// whoever is given a snapshot can run it. It must not send a request or write a file, or print a value it finds.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { labelOf, openSnapshot, readable, readBody, recordingsOf } from '../compare/folder.ts'
import { StrictError } from '../exit.ts'
import { hasAddress } from '../sanitize/looks.ts'
import { sanitizedWith } from '../sanitize/report.ts'
import { findShapes, SHAPES, textHasAddress } from '../sanitize/shapes.ts'
import type { Shape } from '../sanitize/shapes.ts'
import type { CommandIo } from './shared.ts'

/** How many values of each shape were found, by the file and the place in it. */
type Counts = Record<Shape, Map<string, number>>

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
  const { folder, manifest, files } = openSnapshot(path, 'checked')
  const counts: Counts = { address: new Map(), secret: new Map(), telephone: new Map(), ip: new Map() }
  const hit = (file: string) => (shape: Shape, place: string): void => {
    const name = [labelOf(file), place].filter(Boolean).join(' ')
    counts[shape].set(name, (counts[shape].get(name) ?? 0) + 1)
  }
  const prefixes = Object.values(manifest.languages ?? {})
  let unread = 0
  for (const file of files) {
    if (hasAddress(file)) hit(file)('address', 'in a name')
    if (!file.startsWith('files/') && /\.json(\.gz)?$/.test(file)) findShapes(file, readBody(join(folder, file), file, 'checked'), prefixes, hit(file))
    else {
      const found = textHasAddress(readable(file, 'checked', () => readFileSync(join(folder, file))))
      if (found) hit(file)('address', '')
      if (found === undefined) unread++
    }
  }
  const recordings = recordingsOf(folder, manifest)
  for (const [file, found] of recordings) if (found) findShapes(file, readBody(found, file, 'checked'), prefixes, hit(file))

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
