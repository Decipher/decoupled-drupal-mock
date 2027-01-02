// Gives the public files of a sanitized snapshot their other names. `sanitize/file-names.ts` makes them.
import type { Resource } from 'decoupled-drupal-mock'
import { createFileNames, NOT_RECORDED, renameFiles } from '../sanitize/file-names.ts'
import type { FileNames } from '../sanitize/file-names.ts'
import { stableKeys } from '../sanitize/keys.ts'
import type { RecordContext } from './context.ts'
import { pathsOf } from './public-files.ts'

/**
 * Gives the public files their other names in all that was recorded, before anything else is done to it. So whatever is
 * looked for later has the new names in it, and a file that is left out has lost its own where a text links to it.
 *
 * @param recording - The recording, with everything in it but the bytes of the files.
 * @param resources - Every resource it holds, in each copy.
 */
export const nameFiles = (recording: Pick<RecordContext, 'snapshot' | 'options' | 'publicPath'>, resources: Resource[]): FileNames => {
  const keyOf = stableKeys(resources, () => false)
  const names = createFileNames(resources.filter(({ type }) => type === 'file--file').flatMap((file) => {
    const paths = pathsOf(file, recording)
    return paths.length ? [{ id: file.id, key: keyOf(file), paths, filename: file.attributes?.filename as string | undefined }] : []
  }), recording.publicPath)
  recording.snapshot.revise((_, body) => renameFiles(body, names))
  return names
}

/** How many links lead to a file that no entity describes. It is asked at the end, as most are in pages that are left out. */
export const countNotRecorded = (snapshot: RecordContext['snapshot']): number => {
  let count = 0
  snapshot.revise((_, body) => {
    count += JSON.stringify(body).split(`${NOT_RECORDED}.`).length - 1
    return body
  })
  return count
}
