/**
 * The public files the content names, so a frontend against the server gets its images. Each is kept under
 * `files/` at its path below Drupal's public files directory. A file that cannot be read is left out and logged.
 */

import type { Resource } from 'decoupled-drupal-mock'
import { SKIPPED } from '../site/client.ts'
import { SiteError, StopError } from '../site/errors.ts'
import type { RecordContext } from './context.ts'

const PUBLIC = '/sites/default/files/'

/** The URL of each public file a set of file entities names, once each. */
export const publicFilesOf = (files: Resource[]): Set<string> => new Set(files.flatMap((file) => {
  const url = (file.attributes as { uri?: { url?: string } } | undefined)?.uri?.url
  return url && url.startsWith(PUBLIC) ? [url] : []
}))

/** The files of a snapshot, in counts. */
export interface FileCounts {
  kept: number
  bytes: number
  /** How many are left out, by the reason. */
  left: Record<string, number>
}

/** Why a file is left out, by the answer it got. A redirect to another host is not followed, as the file is not the site's own. */
const refusalOf = ({ status, headers }: Response): string => {
  if (status === SKIPPED) return 'skipped by the config'
  return status >= 300 && status < 400 && headers.has('location') ? `${status}, a redirect to another host` : String(status)
}

/**
 * Downloads the public files the recorded languages name.
 *
 * @param context - The recording.
 * @param left - The ids of file entities whose files are left out.
 * @returns How many were kept and left out.
 */
export const recordFiles = async ({ client, languages, log, snapshot }: Pick<RecordContext, 'client' | 'languages' | 'log' | 'snapshot'>, left: ReadonlySet<string> = new Set()): Promise<FileCounts> => {
  const entities = Object.values(languages).flatMap(({ resources }) => resources['file--file'] || [])
  const wanted = entities.filter(({ id }) => !left.has(id))
  const publicFiles = publicFilesOf(wanted)
  const counts: FileCounts = { kept: 0, bytes: 0, left: {} }
  const leaveOut = (reason: string, count = 1): void => { if (count) counts.left[reason] = (counts.left[reason] ?? 0) + count }
  leaveOut('nothing but an account refers to it', left.size)
  leaveOut('not one of the public files', new Set(wanted.filter((entity) => !publicFilesOf([entity]).size).map(({ id }) => id)).size)
  for (const url of publicFiles) {
    // Drupal writes a name into a URL encoded, and the server looks for the name itself.
    const name = decodeURIComponent(url.slice(PUBLIC.length))
    // Windows takes a backslash for a separator too.
    if (name.split(/[\\/]/).includes('..')) { leaveOut('outside the public files'); log(`  file ${url}: outside the public files, left out`); continue }
    let response: Response
    try {
      response = await client.request(url, undefined, { forget: true })
    } catch (error) {
      if (error instanceof StopError) throw error
      leaveOut('no answer')
      log(`  file ${url}: ${(error as Error).message}, left out`)
      continue
    }
    if (!response.ok) { leaveOut(refusalOf(response)); log(`  file ${url}: ${refusalOf(response)}, left out`); continue }
    const bytes = await response.arrayBuffer().catch((err: unknown) => { throw new SiteError(`GET ${url} stopped half way: ${(err as Error).message}`) })
    snapshot.writeBytes(`files/${name}`, Buffer.from(bytes))
    counts.kept++
    counts.bytes += bytes.byteLength
  }
  log(`${counts.kept} public files kept`)
  return counts
}
