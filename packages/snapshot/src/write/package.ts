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
 * @throws {ConfigError} When a package cannot be written there.
 */
export const checkFree = (out: string, snapshot: string): void => {
  if (`${real(resolve(out))}${sep}`.startsWith(`${real(snapshot)}${sep}`)) throw new ConfigError('--out is in the snapshot itself. Give a folder outside it.')
  if (existsSync(out) && (!statSync(out).isDirectory() || readdirSync(out).length)) throw new ConfigError(`${out} is there already and is not empty. Remove it, or give another folder as --out=<folder>.`)
}

/**
 * Writes a package.
 *
 * @param out - Its folder, which `checkFree` has passed.
 * @param files - Its files, by their path there.
 * @param modes - The mode of each file that has one of its own.
 */
export const writePackage = (out: string, files: Iterable<[string, string | Buffer]>, modes: Record<string, number> = {}): void => {
  const root = resolve(out)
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
