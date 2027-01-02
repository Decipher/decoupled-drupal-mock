/**
 * How far a recording is. The parts of it tell this as they go, in type names and counts alone: no path, name or value of
 * the site may be given to it. It prints nothing itself.
 */

import type { Document } from 'decoupled-drupal-mock'
import type { SiteClient } from '../site/client.ts'

/** Is told how far a recording is. */
export interface Progress {
  /** So many resources of a type were read in a language, and whether that is all. */
  type: (langcode: string, type: string, count: number, done: boolean) => void
  /** So many requests of a family were asked, of how many. */
  family: (name: string, asked: number, total: number) => void
}

/**
 * Goes through what a family of requests is asked for, and tells of each once it is done.
 *
 * @param progress - Is told of it, where there is one.
 * @param name - The family.
 * @param items - What is asked for.
 * @yields {T} Each of them.
 */
export const counted = function* <T>(progress: Progress | undefined, name: string, items: T[]): Generator<T, void> {
  for (const [index, item] of items.entries()) {
    yield item
    progress?.family(name, index + 1, items.length)
  }
}

/**
 * Watches a list being read page by page.
 *
 * @param client - The client it is read with.
 * @param tell - Is told how many resources were read so far.
 * @returns The client to read it with instead.
 */
export const watchCount = (client: SiteClient, tell: (count: number) => void): SiteClient => {
  let count = 0
  const get: SiteClient['get'] = async (path, ...rest) => {
    const answer = await client.get(path, ...rest)
    const { data } = Object(answer.body) as Document
    // A list that is read again starts over.
    if (!path.includes('page%5Boffset%5D=')) count = 0
    if (Array.isArray(data)) tell(count += data.length)
    return answer
  }
  return { ...client, get }
}
