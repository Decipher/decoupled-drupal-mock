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
 */
export const recordFiles = async ({ client, languages, log, snapshot }: Pick<RecordContext, 'client' | 'languages' | 'log' | 'snapshot'>, left: ReadonlySet<string> = new Set()): Promise<void> => {
  const publicFiles = publicFilesOf(Object.values(languages).flatMap(({ resources }) => (resources['file--file'] || []).filter(({ id }) => !left.has(id))))
  let kept = 0
  for (const url of publicFiles) {
    // Drupal writes a name into a URL encoded, and the server looks for the name itself.
    const name = decodeURIComponent(url.slice(PUBLIC.length))
    // Windows takes a backslash for a separator too.
    if (name.split(/[\\/]/).includes('..')) { log(`  file ${url}: outside the public files, left out`); continue }
    let response: Response
    try {
      response = await client.request(url, undefined, { forget: true })
    } catch (error) {
      if (error instanceof StopError) throw error
      log(`  file ${url}: ${(error as Error).message}, left out`)
      continue
    }
    if (!response.ok) { log(`  file ${url}: ${refusalOf(response)}, left out`); continue }
    const bytes = await response.arrayBuffer().catch((err: unknown) => { throw new SiteError(`GET ${url} stopped half way: ${(err as Error).message}`) })
    snapshot.writeBytes(`files/${name}`, Buffer.from(bytes))
    kept++
  }
  log(`${kept} public files kept`)
}
