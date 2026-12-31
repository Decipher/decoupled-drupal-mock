/**
 * The files a build writes: the dump, the oracle beside it and the manifest. It owns every write the crawl makes to
 * disk, and the hash of each file. It holds the whole recording in memory and writes it once that is finished. It sends
 * no request, and does not decide what is recorded.
 */

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { gzipSync } from 'node:zlib'
import type { Manifest } from 'decoupled-drupal-mock'
import { readJson } from '../config/json.ts'
import { ConfigError } from '../exit.ts'
import { replaceFiles, UnrestoredError } from './replace.ts'
import type { Folder } from './replace.ts'

export interface SnapshotOptions {
  /** Where the dump is written. */
  out: string
  /** Where the oracle's recordings go. Beside the dump by default, as `<out>.oracle`. */
  oracleOut?: string | undefined
  /** Rewrites the crawled origin in the text of each JSON file. */
  relink: (text: string) => string
}

/** The hash of each file of a build. */
export interface SnapshotHashes {
  /** The files of the dump, by their path there. */
  files: Record<string, string>
  /** The oracle's recordings, by their name. */
  oracleFiles: Record<string, string>
}

/** Every method but `finish` keeps what it is given in memory. A body must not change after it is given. */
export interface SnapshotWriter {
  /** Keeps a file of the dump as it is. */
  writeBytes: (file: string, bytes: Buffer) => void
  /** Keeps a JSON file of the dump. It is written with its origin rewritten, gzipped where its name ends in `.gz`. */
  write: (file: string, body: unknown) => void
  /** Keeps an oracle recording. It is written gzipped, with its origin rewritten and its tokens masked. */
  recordOracle: (file: string, body: unknown) => void
  /**
   * Writes every file, then the manifest, and removes the files of an earlier build. When it fails, the earlier build is
   * as it was.
   */
  finish: (manifestOf: (hashes: SnapshotHashes) => Manifest) => Manifest
}

const MANIFEST = 'manifest.json'
/** Lists the files of a build with no manifest, a file to a line, so that the next one can still remove them. */
const UNFINISHED = '.unfinished'
/** Every name an oracle recording has had. One this build does not make would be replayed against the wrong dump. */
const ORACLE_FILES = ['reads.json.gz', 'writes.json.gz', 'graphql.json.gz']

const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex')

/** Whether a listed path is below a folder. */
const isBelow = (folder: string, file: string): boolean => {
  const path = relative(folder, resolve(folder, file))
  return !isAbsolute(file) && !isAbsolute(path) && path !== '' && path !== '..' && !path.startsWith(`..${sep}`)
}

/** The files an earlier build into a folder lists, the finished and the unfinished. They are removed, so none may be outside. */
const earlierFiles = (out: string): string[] => {
  const manifest = join(out, MANIFEST)
  const unfinished = join(out, UNFINISHED)
  const listed = [
    ...(existsSync(manifest) ? Object.keys((readJson(manifest) as Manifest).files) : []),
    ...(existsSync(unfinished) ? readFileSync(unfinished, 'utf8').split('\n').filter(Boolean) : []),
  ]
  const outside = listed.find((file) => !isBelow(out, file))
  if (outside !== undefined) throw new ConfigError(`The earlier build in ${out} lists the file ${outside}, which is not in that folder. A new build removes what the earlier one lists, so it stopped before it changed anything. Check the folder's ${MANIFEST} and ${UNFINISHED}, or give another \`out\`.`)
  return listed
}

/** The folder beside another that new files are written to first. */
const partialOf = (root: string): string => `${root}.ddm-partial`

/** Fails where a folder's partial one could not be made, as a build is long and writes at its end. It leaves nothing. */
const checkWritable = (root: string): void => {
  const made = mkdirSync(partialOf(root), { recursive: true })
  if (made) rmSync(made, { recursive: true })
}

/**
 * Takes the manifest from an earlier build, so that its folder reads as no finished build until the next one is done.
 * Its other files stay, and are listed for the next build to remove.
 *
 * @param folder - Where the dump is.
 */
export const withdrawManifest = (folder: string): void => {
  const out = resolve(folder)
  const listed = earlierFiles(out)
  if (!existsSync(join(out, MANIFEST))) return
  writeFileSync(join(out, UNFINISHED), listed.map((file) => `${file}\n`).join(''))
  rmSync(join(out, MANIFEST))
}

/**
 * Starts a build. Nothing in its folders changes until `finish`.
 *
 * @param options - Where the files go, and how their origin is rewritten.
 * @throws {ConfigError} When an earlier build there lists a file outside its folder.
 */
export const createSnapshot = (options: SnapshotOptions): SnapshotWriter => {
  const { relink } = options
  const out = resolve(options.out)
  // The recordings live outside the dump: a consumer loads the dump, and only the engine's tests read these.
  const oracleOut = resolve(options.oracleOut || `${out}.oracle`)
  const earlier = earlierFiles(out)
  for (const root of [out, oracleOut]) checkWritable(root)

  /** Each file as a function that gives its bytes, so only one is held in both forms at a time. */
  const dump = new Map<string, () => Buffer>()
  const oracle = new Map<string, () => Buffer>()

  const writeBytes: SnapshotWriter['writeBytes'] = (file, bytes) => { dump.set(file, () => bytes) }
  const write: SnapshotWriter['write'] = (file, body) => {
    dump.set(file, () => {
      const bytes = Buffer.from(relink(JSON.stringify(body)))
      return file.endsWith('.gz') ? gzipSync(bytes, { level: 9 }) : bytes
    })
  }
  const recordOracle: SnapshotWriter['recordOracle'] = (file, body) => {
    oracle.set(file, () => {
      // A token is good for minutes, and the tests never read one: this keeps them out of a public repository anyway.
      const text = JSON.stringify(body, (key: string, value: unknown) => (typeof value === 'string' && /^(access_token|refresh_token|csrf_token|logout_token)$/.test(key) ? '<token>' : value))
      return gzipSync(Buffer.from(relink(text)), { level: 9 })
    })
  }

  /** Writes a new file beside the folder it is for, and gives its hash. */
  const stage = (root: string, file: string, bytes: Buffer): string => {
    const path = join(partialOf(root), 'new', file)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, bytes)
    return sha256(bytes)
  }
  const stageAll = (root: string, held: Map<string, () => Buffer>): Record<string, string> => Object.fromEntries([...held].map(([file, bytes]) => [file, stage(root, file, bytes())]))
  const clearPartial = (): void => { for (const root of [out, oracleOut]) rmSync(partialOf(root), { recursive: true, force: true }) }

  const finish: SnapshotWriter['finish'] = (manifestOf) => {
    // A process that was killed may have left some.
    clearPartial()
    try {
      const manifest = manifestOf({ files: stageAll(out, dump), oracleFiles: stageAll(oracleOut, oracle) })
      stage(out, MANIFEST, Buffer.from(JSON.stringify(manifest, null, 2)))
      const folders: Folder[] = [
        // The manifest goes last, as a folder without one is no finished build.
        { root: oracleOut, partial: partialOf(oracleOut), earlier: ORACLE_FILES, files: [...oracle.keys()] },
        { root: out, partial: partialOf(out), earlier: [MANIFEST, ...earlier], files: [...dump.keys(), MANIFEST] },
      ]
      replaceFiles(folders, { path: join(out, UNFINISHED), files: [...new Set([...earlier, ...dump.keys()])] })
      clearPartial()
      return manifest
    } catch (err) {
      // What could not be put back is still in there.
      if (!(err instanceof UnrestoredError)) clearPartial()
      throw err
    }
  }

  return { writeBytes, write, recordOracle, finish }
}
