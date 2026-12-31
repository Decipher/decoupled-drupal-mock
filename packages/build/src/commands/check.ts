// The `check` command: looks for what is personal or secret in a finished snapshot. It works from the files alone, so
// whoever is given a snapshot can run it. It must not send a request or write a file, or print a value it finds.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Resource } from 'decoupled-drupal-mock'
import { labelOf, openSnapshot, readable, readBody, recordingsOf, whyAbsent } from '../compare/folder.ts'
import { StrictError } from '../exit.ts'
import { createLinkFinder, linkLines } from '../sanitize/links.ts'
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
  // The recorded requests repeat the content that `resources/` has, so only the links there are counted.
  const links = createLinkFinder(manifest.origin)
  let unread = 0
  for (const file of files) {
    if (hasAddress(file)) hit(file)('address', 'in a name')
    if (!file.startsWith('files/') && /\.json(\.gz)?$/.test(file)) {
      const body = readBody(join(folder, file), file, 'checked')
      findShapes(file, body, prefixes, hit(file))
      if (file.startsWith('resources/') && Array.isArray(body)) links.take(body as Resource[])
    } else {
      const found = textHasAddress(readable(file, 'checked', () => readFileSync(join(folder, file))))
      if (found) hit(file)('address', '')
      if (found === undefined) unread++
    }
  }
  const recordings = recordingsOf(folder, manifest)
  for (const { file, path: found } of recordings) if (found) findShapes(file, readBody(found, file, 'checked'), prefixes, hit(file))

  if (manifest.snapshot?.sanitize?.sanitized === false) io.stdout('This snapshot was recorded with sanitizing off, so it is a full copy of what its reader could read.')
  if (manifest.snapshot?.sanitize?.sanitized) io.stdout(`This snapshot was ${sanitizedWith(manifest.snapshot.sanitize.profile)}.`)
  io.stdout(`Files checked: ${files.length - unread + recordings.filter(({ path: found }) => found).length}`)
  if (unread) io.stdout(`Files with no text in them, such as pictures, which this cannot check: ${unread}`)
  for (const why of whyAbsent(folder, recordings)) io.stderr(`Not checked: the recorded requests. ${why}`)
  const found = (Object.keys(SHAPES) as Shape[]).map((shape) => [shape, [...counts[shape]], [...counts[shape].values()].reduce((sum, count) => sum + count, 0)] as const).filter(([,, total]) => total)
  for (const [shape, places, total] of found) for (const line of [`${SHAPES[shape]}: ${total}`, ...places.map(([place, count]) => `  ${place}: ${count}`)]) io.stdout(line)
  for (const line of linkLines(links.found())) io.stdout(line)
  io.stdout(`${found.length ? 'Look at each of these before you share the snapshot.' : 'Nothing was found that looks personal or secret.'} A check goes by the shape of a value and the name of its key, and cannot tell what a text means.`)
  if (strict && found.length) throw new StrictError(`${found.reduce((sum, [,, total]) => sum + total, 0)} values look personal or secret, and \`--strict\` was given.`)
}
