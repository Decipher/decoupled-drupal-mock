// Writes the folder of a package. The files are written to a folder of this run's own first, so a run that fails leaves
// no half of one. It does not decide what a package has.
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { ConfigError } from '../exit.ts'
import { clearPartials, partialFor } from './partial.ts'
import { replaceFiles, UNFINISHED, UnrestoredError } from './replace.ts'

/** Without this file a folder is no package to npm, so it is put in place last. */
const LAST = 'package.json'

/** A path with the links in the part of it that exists resolved. */
const real = (path: string): string => existsSync(path) ? realpathSync(path) : join(real(dirname(path)), relative(dirname(path), path))

/**
 * Checks a folder before anything is read for it. It must be new or empty, as what is in it would be packed too.
 *
 * @param out - The folder.
 * @param snapshot - The folder of the snapshot, which stays as it is.
 * @returns Where the folder is, with the links to it resolved. That is the path to write to.
 * @throws {ConfigError} When a package cannot be written there.
 */
export const checkFree = (out: string, snapshot: string): string => {
  const root = real(resolve(out))
  if (`${root}${sep}`.startsWith(`${real(snapshot)}${sep}`)) throw new ConfigError('--out is in the snapshot itself. Give a folder outside it.')
  if (existsSync(root) && (!statSync(root).isDirectory() || readdirSync(root).length)) throw new ConfigError(`${out} is there already and is not empty. Remove it, or give another folder as --out=<folder>.`)
  return root
}

/**
 * Writes a package. A process that is killed while the files are put in place leaves a list of them there, and no
 * package.json.
 *
 * @param root - Its folder, as `checkFree` gives it.
 * @param files - Its files, by their path there.
 * @param modes - The mode of each file that has one of its own.
 * @param log - Told of a folder that could not be removed after the package was written.
 * @throws {ConfigError} When something was put in the folder since it was checked.
 */
export const writePackage = (root: string, files: Iterable<[string, string | Buffer]>, modes: Record<string, number>, log: (line: string) => void): void => {
  // The name of a recording's partial folder is not used, as an interrupted recording has the earlier files in it.
  const partial = partialFor(root, `.ddm-pack-${randomUUID()}`)
  const written: string[] = []
  try {
    for (const [file, body] of files) {
      const path = join(partial, 'new', file)
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, body, { mode: modes[file] })
      written.push(file)
    }
    if (existsSync(root) && readdirSync(root).some((name) => name !== basename(partial))) throw new ConfigError(`Something was put in ${root} while the package was made, so it was not written there. Give another folder as --out=<folder>.`)
    replaceFiles([{ root, partial, earlier: [], files: [...written.filter((file) => file !== LAST), LAST] }], { path: join(root, UNFINISHED), files: written })
  } catch (err) {
    if (!(err instanceof UnrestoredError)) clearPartials([partial], log)
    throw err
  }
  clearPartials([partial], log)
}
