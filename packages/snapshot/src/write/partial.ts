/**
 * The folder a build's new files are written to before they are put in place, one for each folder it writes. It owns
 * where that folder is, what it may not hold, and putting an earlier build back after a process was killed. It does not
 * decide which files a build has.
 */

import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { ConfigError } from '../exit.ts'
import { UnrestoredError } from './replace.ts'
import type { Folder } from './replace.ts'

const NAME = '.ddm-partial'
/** Lists the new files of a folder, a file to a line. One that is not in `new` any more was put in place. */
const PLACING = 'placing'

/**
 * Where a folder's partial one can be. Beside it is preferred, as the engine refuses a dump with a file that its manifest
 * does not list. A folder that is a mount or a link may be on another disk than what is beside it, and a file can't be
 * renamed from one disk to another.
 */
const partialsOf = (root: string, name = NAME): string[] => [`${root}${name}`, join(root, name)]

/** Whether a listed path is below a folder. */
export const isBelow = (folder: string, file: string): boolean => {
  const path = relative(folder, resolve(folder, file))
  return !isAbsolute(file) && !isAbsolute(path) && path !== '' && path !== '..' && !path.startsWith(`..${sep}`)
}

/**
 * Refuses an oracle's folder that would be removed with another's partial one, or the other way round.
 *
 * @param own - The folder of the dump, and the others that go by its name.
 * @param oracleOut - The folder of the oracle.
 * @throws {ConfigError} When it is one of the others, or either is a partial folder of the other or below it.
 */
export const checkApart = (own: string[], oracleOut: string): void => {
  const holds = (root: string, other: string): boolean => partialsOf(root).some((partial) => other === partial || isBelow(partial, relative(partial, other)))
  if (own.some((root) => root === oracleOut || holds(root, oracleOut) || holds(oracleOut, root))) throw new ConfigError(`\`oracleOut\` is ${oracleOut}, which a recording into ${own[0]} uses for itself. Give another folder.`)
}

/** Puts a file in a folder by way of its partial one, and removes both. */
const tryPartial = (root: string, partial: string, name: string): void => {
  const probe = join(root, `${name}-probe`)
  try {
    mkdirSync(partial, { recursive: true })
    writeFileSync(join(partial, 'probe'), '')
    renameSync(join(partial, 'probe'), probe)
  } finally {
    rmSync(probe, { force: true })
    rmSync(partial, { recursive: true, force: true })
  }
}

/**
 * Finds where a folder's new files can be written and renamed into it. A build is long and writes at its end, so this is
 * tried before it starts. It leaves nothing.
 *
 * @param root - The folder the files belong in, which need not be there.
 * @param name - What the name of the partial folder ends in. A folder of that name is removed, so it is a new one where
 *   the folder may not be a build's.
 * @returns The partial folder.
 * @throws {Error} When the folder can't be made or written.
 */
export const partialFor = (root: string, name = NAME): string => {
  const made = mkdirSync(root, { recursive: true })
  const failures: unknown[] = []
  try {
    for (const partial of partialsOf(root, name)) {
      try {
        tryPartial(root, partial, name)
        return partial
      } catch (err) {
        failures.push(err)
      }
    }
    throw failures.at(-1)
  } finally {
    if (made) rmSync(made, { recursive: true })
  }
}

/**
 * Notes what is about to be put in place, so that `recover` can undo it. Called when every new file is staged.
 *
 * @param folders - The folders that are replaced together.
 * @param note - The path of the note `replaceFiles` writes, below the root of one of them.
 */
export const notePlacing = (folders: Folder[], note: string): void => {
  for (const { root, partial, files } of folders) {
    mkdirSync(join(partial, 'old'), { recursive: true })
    if (dirname(note) === root && existsSync(note)) writeFileSync(join(partial, 'old', relative(root, note)), readFileSync(note))
    writeFileSync(join(partial, PLACING), files.map((file) => `${file}\n`).join(''))
  }
}

/** Every file below a folder, by its path there. A link that was moved may lead nowhere from here, and is still one. */
const filesBelow = (folder: string): string[] => (readdirSync(folder, { recursive: true }) as string[]).filter((file) => !lstatSync(join(folder, file)).isDirectory())

const move = (from: string, to: string): void => {
  mkdirSync(dirname(to), { recursive: true })
  renameSync(from, to)
}

/** Takes the new files out of a folder again. Each goes back to where it was staged, so this can be stopped and repeated. */
const takeBack = (root: string, partial: string): void => {
  for (const file of readFileSync(join(partial, PLACING), 'utf8').split('\n').filter(Boolean)) {
    const [placed, staged] = [join(root, file), join(partial, 'new', file)]
    if (!isBelow(root, file) || existsSync(staged) || !existsSync(placed) || !statSync(placed).isFile()) continue
    move(placed, staged)
    for (let folder = dirname(placed); folder !== root && !readdirSync(folder).length; folder = dirname(folder)) rmdirSync(folder)
  }
}

/**
 * Puts an earlier build back that a process was replacing when it was killed, and removes what else it left. A
 * replacement is under way as long as its note is there.
 *
 * @param roots - The folders of the build.
 * @param note - The path of the note `replaceFiles` writes.
 * @throws {UnrestoredError} When the earlier files can't be put back.
 */
export const recover = (roots: string[], note: string): void => {
  const partials = roots.flatMap((root) => partialsOf(root).map((partial) => ({ root, partial })))
  const placing = existsSync(note) ? partials.filter(({ partial }) => existsSync(join(partial, PLACING))) : []
  try {
    for (const { root, partial } of placing) takeBack(root, partial)
    for (const { root, partial } of placing) {
      const old = join(partial, 'old')
      const kept = relative(root, note)
      // The note goes last, as the rest is put back only while it is there.
      for (const file of filesBelow(old)) if (file !== kept) move(join(old, file), join(root, file))
    }
    for (const { root, partial } of placing) {
      if (dirname(note) !== root) continue
      const kept = join(partial, 'old', relative(root, note))
      if (existsSync(kept)) renameSync(kept, note)
      else rmSync(note)
    }
  } catch (err) {
    throw new UnrestoredError(`An earlier run was stopped while it replaced the files in ${roots.join(' and ')}, and they could not be put back: ${(err as Error).message}. The ones that are missing are in ${placing.map(({ partial }) => join(partial, 'old')).join(' and ')}.`)
  }
  for (const { partial } of partials) rmSync(partial, { recursive: true, force: true })
}

/**
 * Removes the partial folders of a build that is in place, or that was undone. One that can't be removed fails nothing.
 *
 * @param partials - The folders.
 * @param log - Told of one that is left.
 */
export const clearPartials = (partials: string[], log: (line: string) => void): void => {
  for (const partial of partials) {
    try {
      rmSync(partial, { recursive: true, force: true })
    } catch (err) {
      log(`${partial} could not be removed: ${(err as Error).message}. Nothing in it is needed any more.`)
    }
  }
}
