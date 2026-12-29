/**
 * The cache headers of a recording: the pair the site sends with most answers, and what each recorded route sends apart
 * from it. It reads that pair, and changes nothing of an answer but its headers.
 */

import type { Manifest, Recorded } from 'decoupled-drupal-mock'
import { CACHE_HEADERS, isPublic } from 'decoupled-drupal-mock'
import type { SiteClient } from '../site/client.ts'

/** The cache headers a recorded answer keeps. The engine's own list, so what is recorded and what is replayed cannot drift apart. */
export const CACHED: string[] = [...CACHE_HEADERS]

const pairOf = (headers: Record<string, string>): Record<string, string> => Object.fromEntries(CACHED.flatMap((name) => (headers[name] ? [[name, headers[name]!]] : [])))

/**
 * The cache headers the site sends with an answer its page cache may keep, and with one it never keeps: a visitor's
 * JSON:API index, the first one the crawl reads, and the session token. A site that sends no Cache-Control is no
 * Drupal's, so it records none.
 *
 * @param client - The site.
 * @param index - The path of the first index the crawl reads.
 */
export const readCachePairs = async (client: SiteClient, index: string): Promise<Manifest['cache']> => {
  const shared = pairOf((await client.get(index, {}, CACHED)).headers)
  return shared['cache-control'] ? { public: shared, private: pairOf((await client.get('/session/token', {}, CACHED)).headers) } : undefined
}

/**
 * A recorded route keeps the cache headers it sends apart from the pair the engine replays it with, as Canvas's content
 * API varies by token. That is the public pair for an answer a visitor's page cache may keep, and the private one
 * for any other. A header the route did not send, which the pair has, is kept empty, so the replay sends none.
 *
 * @param entry - The answer, with the headers the site sent.
 * @param cache - The site's pairs, or nothing for a site that sends no Cache-Control.
 */
export const apart = (entry: Recorded, cache: Manifest['cache']): Recorded => {
  const others = Object.entries(entry.headers).filter(([name]) => !CACHED.includes(name))
  if (!cache) return { ...entry, headers: Object.fromEntries(others) }
  const control = entry.headers['cache-control']
  const pair = entry.status < 500 && (control === undefined || isPublic(control)) ? cache.public : cache.private
  // Below 500, an answer with no Cache-Control of its own replays with the public pair, so one that took the private
  // pair keeps its Cache-Control even where it is the pair's.
  const own = CACHED.flatMap((name) => ((entry.headers[name] ?? '') !== (pair[name] ?? '') || (name === 'cache-control' && pair === cache.private && entry.status < 500) ? [[name, entry.headers[name] ?? '']] : []))
  return { ...entry, headers: Object.fromEntries([...others, ...own]) }
}
