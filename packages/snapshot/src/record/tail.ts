/**
 * The last page of a collection, kept as it is read. One request for it tells a build later whether the collection has
 * grown or shrunk. JSON:API gives no count of its own: core leaves `meta.count` out unless a module asks for it.
 */

import type { Document } from 'decoupled-drupal-mock'
import type { SiteAnswer, SiteClient } from '../site/client.ts'

/** The last page of a collection: its path, and how many resources Drupal read into it. */
export interface Tail { path: string, size: number }

/**
 * Reads a page's size, with the resources Drupal reports as omitted from it.
 *
 * @param answer - The page.
 * @returns The size and whether another page follows, or nothing when the answer is no page.
 */
export const pageOf = ({ status, body }: SiteAnswer): { size: number, more: boolean } | undefined => {
  const { data, meta, links } = (body ?? {}) as Document
  if (status !== 200 || !Array.isArray(data)) return undefined
  const omitted = Object.keys((meta?.omitted as { links?: Record<string, unknown> } | undefined)?.links ?? {}).filter((key) => key !== 'help')
  return { size: data.length + omitted.length, more: !!links?.next }
}

/**
 * Watches a collection being read.
 *
 * @param client - The client it is read with.
 * @returns The client to read it with instead, and what gives its last page once it is read. That gives nothing for a
 *   collection read by id, whose last page would not show what was added.
 */
export const watchTail = (client: SiteClient): { client: SiteClient, tail: () => Tail | undefined } => {
  let tail: Tail | undefined
  const get: SiteClient['get'] = async (path, ...rest) => {
    const answer = await client.get(path, ...rest)
    const page = pageOf(answer)
    tail = page && !page.more && !path.includes('?sort=id') ? { path, size: page.size } : undefined
    return answer
  }
  return { client: { ...client, get }, tail: () => tail }
}
