/**
 * What the write scripts left on the site, by type. Other modules react to a write with content of their own, such as an
 * activity or a notification, and the scripts' clean-up deletes only what the scripts created. This counts what is left.
 * It deletes nothing, and sends one GET for each type.
 */

import type { RecordContext } from '../record/context.ts'
import { pageOf } from '../record/tail.ts'
import type { Tail } from '../record/tail.ts'
import type { SiteAnswer } from '../site/client.ts'

/** How a type's last page changed, in words, or nothing where it did not. */
const changeOf = ({ size: before, path }: Tail, answer: SiteAnswer): string | undefined => {
  const after = pageOf(answer)
  if (!after) return `could not be counted again: ${answer.status}`
  // Another page follows, so there is one more at least. What is on it was not read.
  if (after.more) return `${Math.max(1, after.size - before)} or more added`
  if (after.size === before) return undefined
  const gone = before - after.size
  // An empty page past the first may have lost pages before it too.
  return gone < 0 ? `${-gone} added` : `${gone}${!after.size && path.includes('offset') ? ' or more' : ''} gone`
}

/**
 * Logs the types that grew or shrank since the site was read. The build is finished by then, so a failure is logged and
 * does not stop it.
 *
 * @param context - The recording, once the write scripts have run.
 */
export const logLeftBehind = async ({ client, options, languages, authorized, log }: RecordContext): Promise<void> => {
  // A resource is the same one in every language, so one language is counted.
  const { listed = {}, tails = {} } = languages[options.defaultLanguage] ?? {}
  const changed: string[] = []
  try {
    for (const [type, tail] of Object.entries(tails)) {
      const change = changeOf(tail, await client.get(tail.path, authorized()))
      if (change) changed.push(`  ${type}: ${change}`)
    }
  } catch (err) {
    log(`The types could not be counted again after the write scripts: ${(err as Error).message}`)
    return
  }
  log(changed.length ? 'The write scripts left these types changed. Restore the database before the site is recorded again:' : 'The write scripts left no type with more or fewer resources.')
  for (const line of changed) log(line)
  const uncounted = Object.keys(listed).filter((type) => !(type in tails))
  if (uncounted.length) log(`  not counted, as they are read by id: ${uncounted.join(', ')}`)
}
