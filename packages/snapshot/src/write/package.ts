// Writes the folder of a package. The files are written beside it first, so a run that fails leaves no half of one. It
// does not decide what a package has.
import { existsSync, mkdirSync, readdirSync, realpathSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { ConfigError } from '../exit.ts'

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
 * Writes a package.
 *
 * @param root - Its folder, as `checkFree` gives it.
 * @param files - Its files, by their path there.
 * @param modes - The mode of each file that has one of its own.
 */
export const writePackage = (root: string, files: Iterable<[string, string | Buffer]>, modes: Record<string, number> = {}): void => {
  const partial = `${root}.ddm-partial`
  rmSync(partial, { recursive: true, force: true })
  try {
    for (const [file, body] of files) {
      mkdirSync(dirname(join(partial, file)), { recursive: true })
      writeFileSync(join(partial, file), body, { mode: modes[file] })
    }
    if (existsSync(root)) rmdirSync(root)
    renameSync(partial, root)
  } catch (err) {
    rmSync(partial, { recursive: true, force: true })
    throw err
  }
}
