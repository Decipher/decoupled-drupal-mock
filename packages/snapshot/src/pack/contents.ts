// What a package takes from a snapshot: the files its manifest lists and, when asked for, the recorded requests and the
// report beside it. It reads each file once and holds it against its hash. It must not follow a link or write a file.
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { basename, dirname, join, relative, sep } from 'node:path'
import { DUMP_FORMAT } from 'decoupled-drupal-mock'
import { labelOf, readable, recordingsOf, whyAbsent } from '../compare/folder.ts'
import type { Finished } from '../compare/folder.ts'
import { ConfigError } from '../exit.ts'

/** The files of a package, by their path in it. */
export type Contents = Map<string, Buffer>

const REPORT = ['report.md', 'report.json']

/**
 * Paths npm leaves out of any package, or reads as rules for what to leave out. It looks for them in every folder, and
 * takes no notice of their case.
 */
const NEVER_PACKED = /(^|\/)((\.git|\.svn|\.hg|cvs|\.npmrc|\.npmignore|\.gitignore|\.ds_store|\.lock-wscript|\.wafpickle-[^/]*|npm-debug\.log|\._[^/]*|[^/]*\*[^/]*|\.[^/]*\.swp|[^/]*\.orig|build\/config\.gypi)(\/|$)|archived-packages\/)/i

/** Reads a file below a folder. The path to it from there must have no link in it, as one can lead anywhere. */
const readOwn = (root: string, file: string, label = labelOf(file)): Buffer => {
  const path = join(root, file)
  const isLink = readable(label, 'packed', () => realpathSync(path) !== join(realpathSync(root), file))
  if (isLink) throw new ConfigError(`${label} is a link, and \`pack\` follows none. Put the file itself there.`)
  return readable(label, 'packed', () => readFileSync(path))
}

/** Reads a file that the manifest lists. The bytes that are checked are the bytes that are packed. */
const readListed = (root: string, file: string, hash: string | undefined, label = labelOf(file)): Buffer => {
  const bytes = readOwn(root, file, label)
  if (createHash('sha256').update(bytes).digest('hex') !== hash) throw new ConfigError(`${label} is not as the manifest lists it, so the snapshot was not packed. Get another copy.`)
  return bytes
}

/**
 * The files of the snapshot itself, for `dump/`. One that the manifest does not list is no part of it.
 *
 * @param path - The folder, as it was given.
 * @param opened - The snapshot.
 * @throws {ConfigError} When a file is a link or has changed, or the engine would not load the package.
 */
export const snapshotFiles = (path: string, { folder, manifest }: Finished): Contents => {
  const format = manifest.format ?? 1
  if (format !== DUMP_FORMAT) throw new ConfigError(`${path} is a snapshot of format ${format}, and this release packs format ${DUMP_FORMAT}. Pack it with the release that recorded it.`)
  const listed = Object.entries(manifest.files ?? {})
  const unpackable = listed.filter(([file]) => NEVER_PACKED.test(file)).length
  if (unpackable) throw new ConfigError(`npm leaves ${unpackable} of the files out of any package because of its name, and the mock does not load a snapshot that lacks one. Record the site without it, or with \`hashNames\` on.`)
  return new Map([...listed.map(([file, hash]) => [`dump/${file}`, readListed(folder, file, hash)] as const), ['dump/manifest.json', readOwn(folder, 'manifest.json')]])
}

/**
 * The recorded requests, for `oracle/`. The commands that replay them find them there beside `dump/`.
 *
 * @param path - The folder of the snapshot, as it was given.
 * @param opened - The snapshot.
 * @throws {ConfigError} When there are none, or one is not found.
 */
export const recordingFiles = (path: string, { folder, manifest }: Finished): Contents => {
  const recordings = recordingsOf(folder, manifest)
  if (!recordings.length) throw new ConfigError(`${path} has no recorded requests to pack. Leave out --with-recordings.`)
  const absent = whyAbsent(folder, recordings)
  if (absent.length) throw new ConfigError(`The recorded requests of ${path} cannot be packed. ${absent.join(' ')}`)
  const parent = dirname(folder)
  return new Map(recordings.map(({ file, path: found }) => [`oracle/${file}`, readListed(parent, relative(parent, found!), manifest.oracle?.[file], labelOf(file))]))
}

/**
 * The report `record` wrote beside the snapshot, for `report/`.
 *
 * @param path - The folder of the snapshot, as it was given.
 * @param opened - The snapshot.
 * @throws {ConfigError} When there is none.
 */
export const reportFiles = (path: string, { folder }: Finished): Contents => {
  const beside = `${basename(folder)}.report`
  if (REPORT.some((file) => !existsSync(join(dirname(folder), beside, file)))) throw new ConfigError(`${path} has no ${REPORT.join(' and ')} in \`${beside}\` beside it. Leave out --with-report.`)
  return new Map(REPORT.map((file) => [`report/${file}`, readOwn(dirname(folder), `${beside}${sep}${file}`, file)]))
}
