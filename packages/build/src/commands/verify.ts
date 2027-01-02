// The `verify` command: replays the recorded requests of a snapshot against the mock, with that snapshot in it. It works
// from the files alone. It must not send a request, write a file or print a value of an answer's body.
import { createDrupal } from 'decoupled-drupal-mock'
import type { Dump } from 'decoupled-drupal-mock'
import { loadDump } from 'decoupled-drupal-mock/node'
import { nameOf } from '../compare/answers.ts'
import type { RecordedRead } from '../compare/answers.ts'
import { labelOf, openSnapshot, readBody, recordingsOf, whyAbsent } from '../compare/folder.ts'
import type { Finished } from '../compare/folder.ts'
import { replay } from '../compare/replay.ts'
import { ConfigError, MismatchError } from '../exit.ts'
import type { CommandIo } from './shared.ts'

const READS = 'reads.json.gz'
const LEFT_OUT = 'Sanitizing leaves out a request whose answer it takes something from'
/** The mock gives such a list the links of the language that was asked for, so it is no mistake of the mock. */
const OTHER_LANGUAGE = 'An empty list with its links in another language, as Drupal was seen to answer'

/** Loads the snapshot as `serve` does. The mock's message can name a file, and the name of a file can be a person's. */
const load = (path: string, { folder, files }: Finished): Dump => {
  try {
    return loadDump(folder)
  } catch (err) {
    const { message } = err as Error
    const isPrintable = !(err instanceof SyntaxError) && !files.some((file) => labelOf(file) !== file && message.includes(file))
    throw new ConfigError(`The mock cannot load ${path}: ${isPrintable ? message : 'a file in it is not the one its manifest lists.'}`)
  }
}

/** The recorded requests of a snapshot, or why there are none to replay. */
const readsOf = (path: string, { folder, manifest }: Finished): RecordedRead[] => {
  const recording = recordingsOf(folder, manifest).find(({ file }) => file === READS)
  if (!recording) throw new ConfigError(`${path} has no recorded requests, so there is nothing to replay. Name a file of requests in \`requests\` of the config, and record the site again.`)
  if (!recording.path) throw new ConfigError(`${path} has recorded requests that cannot be replayed. ${whyAbsent(folder, [recording]).join(' ')}`)
  const reads = readBody(recording.path, READS, 'replayed') as RecordedRead[]
  if (!reads.length) throw new ConfigError(`${path} has no recorded requests left. ${LEFT_OUT}.`)
  return reads
}

/** How many there are of each kind, the most common first. */
const countKinds = (kinds: string[]): string[] => {
  const counts = new Map<string, number>()
  for (const kind of kinds) counts.set(kind, (counts.get(kind) ?? 0) + 1)
  return [...counts].sort(([, a], [, b]) => b - a).map(([kind, count]) => `  ${kind}: ${count}`)
}

/**
 * Runs `verify <snapshot>`.
 *
 * @param path - The folder of the snapshot.
 * @param io - Where lines are printed.
 * @throws {ConfigError} When the folder holds no whole snapshot, or no recorded request.
 * @throws {MismatchError} When the mock answers one in another way than the site did.
 */
export const verifyCommand = (path: string, io: Pick<CommandIo, 'stdout'>): void => {
  const opened = openSnapshot(path, 'replayed')
  const reads = readsOf(path, opened)
  const dump = load(path, opened)
  // The links of the recorded answers have the origin of the manifest. With `jsonapi.debug` on, the site named what it omits.
  const mock = createDrupal(dump, { baseUrl: dump.manifest.origin, jsonapi: { debug: !!dump.manifest.drupal.jsonapiDebug } })
  const { matched, withoutBody, inOtherLanguage, withoutOmitted, mismatches } = replay(mock, reads, dump.manifest)
  const lines = [
    `Recorded requests: ${reads.length}`,
    `Answered as the site did: ${matched}`,
    ...(withoutBody ? [`  ${withoutBody} of them by the status and headers alone, as the answer is a page or a text`] : []),
    ...(inOtherLanguage ? [`${OTHER_LANGUAGE}: ${inOtherLanguage}`] : []),
    ...(withoutOmitted ? [`Compared without the list of what the site omits, as the mock does not give one: ${withoutOmitted}`] : []),
    ...(mismatches.length ? [`Not answered as the site did: ${mismatches.length}`, ...countKinds(mismatches.map(({ kind }) => kind))] : []),
    ...mismatches.flatMap(({ read, detail }) => [nameOf(read), `  ${detail}`]),
    ...(opened.manifest.oracle?.['writes.json.gz'] ? ['Not replayed: writes.json.gz. `verify` sends no request that writes.'] : []),
    ...(opened.manifest.snapshot?.sanitize?.sanitized ? [`${LEFT_OUT}, so these are the ones that remain.`] : []),
  ]
  for (const line of lines) io.stdout(line)
  if (mismatches.length) throw new MismatchError(`${mismatches.length} of ${reads.length} recorded requests are not answered as the site did.`)
}
