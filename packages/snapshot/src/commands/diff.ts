// The `diff` command: what changed between two finished snapshots. It works from the files alone, and must not send a
// request or write a file.
import { compareSnapshots } from '../compare/diff.ts'
import { openSnapshot, recordingsOf, whyAbsent } from '../compare/folder.ts'
import { markdownOf } from '../compare/markdown.ts'
import type { Side } from '../compare/sides.ts'
import type { Options } from '../args.ts'
import { ChangedError } from '../exit.ts'
import type { CommandIo } from './shared.ts'

const sideOf = (path: string, io: Pick<CommandIo, 'stderr'>): Side => {
  const { folder, manifest } = openSnapshot(path, 'compared')
  const recordings = recordingsOf(folder, manifest)
  for (const why of whyAbsent(folder, recordings)) io.stderr(`Not compared: the recorded requests of ${path}. ${why}`)
  return { folder, manifest, recordings: Object.fromEntries(recordings.map(({ file, path: found }) => [file, found])) }
}

/**
 * Runs `diff <old> <new>`.
 *
 * @param paths - The folders of the two snapshots, the old one first.
 * @param io - Where the findings are printed, and what could not be found.
 * @param options - The options of the command line.
 * @throws {ConfigError} When a folder holds no whole snapshot.
 * @throws {ChangedError} When the shape changed and `--exit-code` was given.
 */
export const diffCommand = (paths: [string, string], io: Pick<CommandIo, 'stdout' | 'stderr'>, options: Options): void => {
  const [from, to] = paths.map((path) => sideOf(path, io)) as [Side, Side]
  const { content, ...found } = compareSnapshots(from, to)
  const findings = options.has('--shape') ? found : { ...found, content }
  io.stdout(options.get('--format') === 'json' ? JSON.stringify(findings, null, 2) : markdownOf(findings, to.manifest?.defaultLanguage).trimEnd())
  if (options.has('--exit-code') && findings.shape.changed) throw new ChangedError('The shape of the API changed, and `--exit-code` was given.')
}
