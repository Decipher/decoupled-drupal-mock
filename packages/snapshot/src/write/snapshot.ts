/**
 * The files a build writes: the dump, the oracle beside it and the manifest. It owns every write the crawl makes to
 * disk, and the hash of each file. It holds the whole recording in memory and writes it once that is finished. It sends
 * no request, and does not decide what is recorded.
 */

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import type { Manifest } from 'decoupled-drupal-mock'
import { readJson } from '../config/json.ts'
import { ConfigError } from '../exit.ts'
import { SiteError } from '../site/errors.ts'
import { checkApart, clearPartials, isBelow, notePlacing, partialFor, recover } from './partial.ts'
import { replaceFiles, UnrestoredError } from './replace.ts'
import type { Folder } from './replace.ts'

export interface SnapshotOptions {
  /** Where the dump is written. */
  out: string
  /** Where the oracle's recordings go. Beside the dump by default, as `<out>.oracle`. */
  oracleOut?: string | undefined
  /** Rewrites the crawled origin in the text of each JSON file. */
  relink: (text: string) => string
  /** Told of a folder that could not be removed after the build. */
  log?: ((line: string) => void) | undefined
}

/** The hash of each file of a build. */
export interface SnapshotHashes {
  /** The files of the dump, by their path there. */
  files: Record<string, string>
  /** The oracle's recordings, by their name. */
  oracleFiles: Record<string, string>
}

/** Until `finish`, everything is held in memory. A body must not change after it is given. */
export interface SnapshotWriter {
  /** Keeps a file of the dump as it is. It throws a `SiteError` for one that would be outside its folder, as `write` and `recordOracle` do. */
  writeBytes: (file: string, bytes: Buffer) => void
  /** Keeps a JSON file of the dump. It is written with its origin rewritten, gzipped where its name ends in `.gz`. */
  write: (file: string, body: unknown) => void
  /** Keeps an oracle recording. It is written gzipped, with its origin rewritten and its tokens masked. */
  recordOracle: (file: string, body: unknown) => void
  /** Keeps a file of the report, which goes beside the dump and not in it. It is written as it is. */
  writeReport: (file: string, text: string) => void
  /** The folder the report goes to. */
  reportOut: string
  /**
   * Passes each JSON body it holds through a function, those of the oracle too, and holds what that gives instead. A
   * file it gives nothing for is left out. Bytes are not passed.
   */
  revise: (change: (file: string, body: unknown) => unknown) => void
  /**
   * Writes every file, then the manifest, and removes the files of an earlier build. When it fails, the earlier build is
   * as it was.
   */
  finish: (manifestOf: (hashes: SnapshotHashes) => Manifest) => Manifest
}

/** A file as it is held: a JSON body, or bytes that are written as they are. */
type Held = { body: unknown } | { bytes: Buffer }

const MANIFEST = 'manifest.json'
/** Lists the files of a build with no manifest, a file to a line, so that the next one can still remove them. */
const UNFINISHED = '.unfinished'
/** Every name an oracle recording has had. One this build does not make would be replayed against the wrong dump. */
const ORACLE_FILES = ['reads.json.gz', 'writes.json.gz', 'graphql.json.gz']

/** The files of a report. A build that writes none takes an earlier one's away, as it is about other files. */
const REPORT_FILES = ['report.md', 'report.json']

const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex')

/** The bytes of a file. A JSON body is made into them only as it is written, so only one is held in both forms at a time. */
const bytesOf = (file: string, held: Held, textOf: (body: unknown) => string): Buffer => {
  if ('bytes' in held) return held.bytes
  const bytes = Buffer.from(textOf(held.body))
  return file.endsWith('.gz') ? gzipSync(bytes, { level: 9 }) : bytes
}

/** An oracle recording as text. A token is good for minutes, and the tests never read one: this keeps them out of a public repository anyway. */
const maskedText = (body: unknown): string => JSON.stringify(body, (key: string, value: unknown) => (typeof value === 'string' && /^(access_token|refresh_token|csrf_token|logout_token)$/.test(key) ? '<token>' : value))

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

/**
 * Holds the files of one folder, and refuses one that would be written outside it. A path can be made from what the site
 * answers. The error does not name it, as the name of a file can be a person's.
 */
const holder = (root: string, files: Map<string, Held>) => (file: string, held: Held): void => {
  if (!isBelow(root, file)) throw new SiteError('The site gave a name that leads out of the folder of the recording, so nothing was written.')
  files.set(file, held)
}

/** Where a build's files go. The oracle is kept outside the dump: a consumer loads the dump, and only the engine's tests read the oracle. */
const rootsOf = (options: Pick<SnapshotOptions, 'out' | 'oracleOut'>): { out: string, oracleOut: string, reportOut: string } => {
  const out = resolve(options.out)
  const oracleOut = resolve(options.oracleOut || `${out}.oracle`)
  const reportOut = `${out}.report`
  checkApart([out, reportOut], oracleOut)
  return { out, oracleOut, reportOut }
}

/**
 * Takes the manifest from an earlier build, so that its folder reads as no finished build until the next one is done.
 * Its other files stay, and are listed for the next build to remove.
 *
 * @param options - Where the dump and its oracle are.
 */
export const withdrawManifest = (options: Pick<SnapshotOptions, 'out' | 'oracleOut'>): void => {
  const { out, oracleOut, reportOut } = rootsOf(options)
  recover([out, oracleOut, reportOut], join(out, UNFINISHED))
  const listed = earlierFiles(out)
  if (!existsSync(join(out, MANIFEST))) return
  writeFileSync(join(out, UNFINISHED), listed.map((file) => `${file}\n`).join(''))
  rmSync(join(out, MANIFEST))
}

/**
 * Starts a build. Nothing in its folders changes until `finish`, but an earlier build is put back where a process was
 * killed while it replaced it.
 *
 * @param options - Where the files go, and how their origin is rewritten.
 * @throws {ConfigError} When an earlier build there lists a file outside its folder, or the two folders are in each
 *   other's way.
 */
export const createSnapshot = (options: SnapshotOptions): SnapshotWriter => {
  const { relink, log = () => {} } = options
  const { out, oracleOut, reportOut } = rootsOf(options)
  const note = join(out, UNFINISHED)
  recover([out, oracleOut, reportOut], note)
  const earlier = earlierFiles(out)
  const partials = new Map([out, oracleOut, reportOut].map((root) => [root, partialFor(root)]))

  const dump = new Map<string, Held>()
  const oracle = new Map<string, Held>()
  const report = new Map<string, Buffer>()
  const [toDump, toOracle] = [holder(out, dump), holder(oracleOut, oracle)]

  const writeBytes: SnapshotWriter['writeBytes'] = (file, bytes) => { toDump(file, { bytes }) }
  const write: SnapshotWriter['write'] = (file, body) => { toDump(file, { body }) }
  const recordOracle: SnapshotWriter['recordOracle'] = (file, body) => { toOracle(file, { body }) }
  const writeReport: SnapshotWriter['writeReport'] = (file, text) => { report.set(file, Buffer.from(text)) }
  const revise: SnapshotWriter['revise'] = (change) => {
    for (const files of [dump, oracle]) {
      for (const [file, held] of files) {
        if ('bytes' in held) continue
        const body = change(file, held.body)
        if (body === undefined) files.delete(file)
        else files.set(file, { body })
      }
    }
  }

  /** Writes a new file to the partial folder of the one it is for, and gives its hash. */
  const stage = (root: string, file: string, bytes: Buffer): string => {
    const path = join(partials.get(root)!, 'new', file)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, bytes)
    return sha256(bytes)
  }
  const stageAll = (root: string, files: Map<string, Held>, textOf: (body: unknown) => string): Record<string, string> => Object.fromEntries([...files].map(([file, held]) => [file, stage(root, file, bytesOf(file, held, (body) => relink(textOf(body))))]))

  const finish: SnapshotWriter['finish'] = (manifestOf) => {
    try {
      const manifest = manifestOf({ files: stageAll(out, dump, (body) => JSON.stringify(body)), oracleFiles: stageAll(oracleOut, oracle, maskedText) })
      for (const [file, bytes] of report) stage(reportOut, file, bytes)
      stage(out, MANIFEST, Buffer.from(JSON.stringify(manifest, null, 2)))
      const folders: Folder[] = [
        // The manifest goes last, as a folder without one is no finished build.
        { root: oracleOut, partial: partials.get(oracleOut)!, earlier: ORACLE_FILES, files: [...oracle.keys()] },
        ...(report.size || REPORT_FILES.some((file) => existsSync(join(reportOut, file))) ? [{ root: reportOut, partial: partials.get(reportOut)!, earlier: REPORT_FILES, files: [...report.keys()] }] : []),
        { root: out, partial: partials.get(out)!, earlier: [MANIFEST, ...earlier], files: [...dump.keys(), MANIFEST] },
      ]
      notePlacing(folders, note)
      replaceFiles(folders, { path: note, files: [...new Set([...earlier, ...dump.keys()])] })
      clearPartials([...partials.values()], log)
      return manifest
    } catch (err) {
      // What could not be put back is still in there, and the next build puts it back.
      if (!(err instanceof UnrestoredError)) clearPartials([...partials.values()], log)
      throw err
    }
  }

  return { writeBytes, write, recordOracle, writeReport, reportOut, revise, finish }
}
