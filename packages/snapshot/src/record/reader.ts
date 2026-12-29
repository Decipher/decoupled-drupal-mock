/**
 * Whether the build's token is of use: that the site takes it, and that it reads more than a visitor does. It sends one
 * request and records nothing.
 */

import type { Access, Document } from 'decoupled-drupal-mock'
import { SiteError, TokenRefusedError } from '../site/errors.ts'
import type { RecordContext, RecordOptions } from './context.ts'
import { checkIndex, indexOrder, indexPath } from './indexes.ts'

/**
 * Reads the index with the build's token, so a token that is no use stops the recording before it reads any content.
 *
 * @param context - A recording with a token.
 * @throws {SiteError} When the token does not read the index. It gives the site's reason, where the site gave one.
 */
export const checkToken = async ({ client, options, authorized }: Pick<RecordContext, 'client' | 'authorized'> & { options: Pick<RecordOptions, 'languages'> }): Promise<void> => {
  const path = indexPath(indexOrder(options.languages)[0]![1])
  const answer = await client.get(path, authorized()).catch((err: unknown) => {
    throw err instanceof TokenRefusedError && err.reason ? new SiteError(`${err.message} The site said: ${err.reason}`) : err
  })
  checkIndex(path, answer)
  const { status, body } = answer
  if (status === 200) return
  const reason = (body as Document | undefined)?.errors?.[0]?.detail
  throw new SiteError(`GET ${path} answered ${status} with the recording's token.${reason ? ` The site said: ${reason}` : ''}`)
}

/** Whether a visitor is kept from something of a type the administrator read. */
const keepsBack = ({ visible, hidden, withheld, forbidden }: Access, count: number): boolean => !!(visible || hidden || withheld || (forbidden && count))

/** What is said where the token was of no use. */
export const NOTHING_ADDED = 'The administrator read added nothing: the token reads the same resources and fields as a visitor. Check its scope on the site, and the roles of its user.'

/** Whether the build's token read a resource or a field that a visitor did not. */
export const readMore = ({ languages }: Pick<RecordContext, 'languages'>): boolean =>
  Object.values(languages).some(({ access, listed }) => Object.entries(access).some(([type, entry]) => keepsBack(entry, listed[type]?.length ?? 0)))
