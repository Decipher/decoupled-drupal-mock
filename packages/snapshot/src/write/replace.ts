/**
 * Puts the files of a finished build in the place of an earlier one's. The new files are on disk already, in a folder
 * of their own, so this only renames. It undoes what it did when a step fails. It does not decide which files a build has.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { ConfigError } from '../exit.ts'

/** Lists the files of a build with no manifest, a file to a line, so that the next one can still remove them. */
export const UNFINISHED = '.unfinished'

export interface Folder {
  /** Where the files belong. */
  root: string
  /** The folder that holds the new files in `new`. The earlier ones are kept in its `old` until the end. */
  partial: string
  /** The files an earlier build left, which are taken away. */
  earlier: string[]
  /** The new files, in the order they are put in place. */
  files: string[]
}

/** A replacement that failed and could not be undone, so the earlier files are not all where they were. */
export class UnrestoredError extends ConfigError {}

/** Whether a path is a file. A folder is never taken away. */
const isFile = (path: string): boolean => existsSync(path) && statSync(path).isFile()

/**
 * Replaces the files of an earlier build. A file that neither build has stays where it is.
 *
 * @param folders - The folders, which are replaced together.
 * @param note - A file that lists the old and the new files of the dump while they are moved. A process that is killed
 *   leaves it, so the next build knows what to remove.
 * @param note.path - Where it is written.
 * @param note.files - What it lists, a file to a line.
 * @throws {UnrestoredError} When a step failed and the earlier files could not be put back.
 */
export const replaceFiles = (folders: Folder[], note: { path: string, files: string[] }): void => {
  const undo: Array<() => void> = []
  const makeFolder = (path: string): void => {
    const made = mkdirSync(path, { recursive: true })
    if (made) undo.push(() => { rmSync(made, { recursive: true }) })
  }
  const move = (from: string, to: string): void => {
    makeFolder(dirname(to))
    renameSync(from, to)
    undo.push(() => { renameSync(to, from) })
  }
  try {
    makeFolder(dirname(note.path))
    const noted = existsSync(note.path) ? readFileSync(note.path) : undefined
    undo.push(() => { if (noted) writeFileSync(note.path, noted); else rmSync(note.path, { force: true }) })
    writeFileSync(note.path, note.files.map((file) => `${file}\n`).join(''))
    for (const { root, partial, earlier, files } of folders) {
      for (const file of new Set([...earlier, ...files])) if (isFile(join(root, file))) move(join(root, file), join(partial, 'old', file))
    }
    for (const { root, partial, files } of folders) for (const file of files) move(join(partial, 'new', file), join(root, file))
    rmSync(note.path)
  } catch (err) {
    try {
      for (const back of undo.reverse()) back()
    } catch (failure) {
      throw new UnrestoredError(`The new files could not be put in place: ${(err as Error).message}. Nor could the earlier ones be put back: ${(failure as Error).message}. The earlier ones that are missing are in ${folders.map(({ partial }) => join(partial, 'old')).join(' and ')}.`)
    }
    throw err
  }
}
