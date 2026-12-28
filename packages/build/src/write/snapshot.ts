/**
 * The files a build writes: the dump, the oracle beside it and the manifest. It owns every write the crawl makes to
 * disk, and the hash of each file. It sends no request, and does not decide what is recorded.
 */

import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import type { Manifest } from 'decoupled-drupal-mock'

export interface SnapshotOptions {
  /** Where the dump is written. */
  out: string
  /** Where the oracle's recordings go. Beside the dump by default, as `<out>.oracle`. */
  oracleOut?: string | undefined
  /** Rewrites the crawled origin in the text of each JSON file. */
  relink: (text: string) => string
}

export interface SnapshotWriter {
  /** The hash of each file written to the dump, by its path there. */
  files: Record<string, string>
  /** The hash of each oracle recording, by its name. */
  oracleFiles: Record<string, string>
  /** Writes a file of the dump as it is. */
  writeBytes: (file: string, bytes: Buffer) => void
  /** Writes a JSON file of the dump with its origin rewritten, gzipped where its name ends in `.gz`. */
  write: (file: string, body: unknown) => void
  /** Writes an oracle recording, gzipped, with its origin rewritten and its tokens masked. */
  recordOracle: (file: string, body: unknown) => void
  /** Writes the manifest, which makes the directory a finished build. */
  finish: (manifest: Manifest) => void
}

const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex')

/**
 * Starts a build in a directory: what an earlier build left there is removed, and each file is written as it is given.
 *
 * @param options - Where the files go, and how their origin is rewritten.
 */
export const createSnapshot = (options: SnapshotOptions): SnapshotWriter => {
  const { out, relink } = options
  const files: Record<string, string> = {}

  // What an earlier build into this directory wrote and this one might not: the manifest refuses a file it does not list.
  // The manifest goes first, as a directory without one is no finished build, which is what a build that stops leaves.
  // `.unfinished` lists what such a build wrote, a file to a line, so that the next one can still remove it.
  const manifestFile = join(out, 'manifest.json')
  const unfinished = join(out, '.unfinished')
  const written = [
    ...(existsSync(manifestFile) ? Object.keys((JSON.parse(readFileSync(manifestFile, 'utf8')) as Manifest).files) : []),
    ...(existsSync(unfinished) ? readFileSync(unfinished, 'utf8').split('\n').filter(Boolean) : []),
  ]
  mkdirSync(out, { recursive: true })
  writeFileSync(unfinished, written.map((file) => `${file}\n`).join(''))
  rmSync(manifestFile, { force: true })
  for (const file of written) rmSync(join(out, file), { force: true })

  const writeBytes: SnapshotWriter['writeBytes'] = (file, bytes) => {
    const path = join(out, file)
    mkdirSync(join(path, '..'), { recursive: true })
    appendFileSync(unfinished, `${file}\n`)
    writeFileSync(path, bytes)
    files[file] = sha256(bytes)
  }
  // The recordings live outside the dump: a consumer loads the dump, and only the engine's tests read these.
  const oracleOut = (options.oracleOut || `${out.replace(/\/+$/, '')}.oracle`).replace(/\/+$/, '')
  const oracleFiles: Record<string, string> = {}
  // A recording this build does not make would be replayed against a dump it was not made with.
  for (const file of ['reads.json.gz', 'writes.json.gz', 'graphql.json.gz']) rmSync(join(oracleOut, file), { force: true })
  const recordOracle: SnapshotWriter['recordOracle'] = (file, body) => {
    // A token is good for minutes, and the tests never read one: this keeps them out of a public repository anyway.
    const text = JSON.stringify(body, (key: string, value: unknown) => (typeof value === 'string' && /^(access_token|refresh_token|csrf_token|logout_token)$/.test(key) ? '<token>' : value))
    const bytes = gzipSync(Buffer.from(relink(text)), { level: 9 })
    mkdirSync(oracleOut, { recursive: true })
    writeFileSync(join(oracleOut, file), bytes)
    oracleFiles[file] = sha256(bytes)
  }
  const write: SnapshotWriter['write'] = (file, body) => {
    const text = relink(JSON.stringify(body))
    writeBytes(file, file.endsWith('.gz') ? gzipSync(Buffer.from(text), { level: 9 }) : Buffer.from(text))
  }
  const finish: SnapshotWriter['finish'] = (manifest) => {
    writeFileSync(manifestFile, JSON.stringify(manifest, null, 2))
    rmSync(unfinished)
  }

  return { files, oracleFiles, writeBytes, write, recordOracle, finish }
}
