/**
 * The oracle's reads: real queries with Drupal's real answers, for the engine's tests. It records what it is told to ask,
 * and does not know how an account signs in.
 */

import { resolve } from 'decoupled-drupal-mock/recorded-writes'
import { ConfigError } from '../exit.ts'
import { SKIPPED } from '../site/client.ts'
import { apart, CACHED } from './cache.ts'
import type { RecordContext } from './context.ts'
import { requestLimits } from './past-limits.ts'
import { counted } from './progress.ts'

/** The file the reads are kept in, beside the dump. */
const READS = 'reads.json.gz'

/** An oracle line's account, where it starts with `@name`, and its request. */
export const askedAs = (line: string): [string | undefined, string] => /^(?:@(\S+)\s+)?(.+)$/.exec(line)!.slice(1) as [string | undefined, string]

/** A link that signs an account out holds its session's token, which is no use once the session ends. */
export const withoutToken = <T>(entry: T): T => JSON.parse(JSON.stringify(entry).replace(/([?&]token=)[\w-]{43}(?![\w-])/g, '$1token')) as T

/**
 * Whether a request asks for the session token. The token is the whole of its answer, so no key names it for the
 * recordings' replacer: it is masked by its path, in the reads and in the writes alike.
 */
export const isSessionToken = (request: string): boolean => request.split('?')[0] === '/session/token'

/** Gives the id `{type:n}` stands for: the nth resource of that type in the default language's dump. */
export const resourceIds = ({ options, languages }: RecordContext) => (type: string, index: number): string | undefined => languages[options.defaultLanguage]?.resources[type]?.[index]?.id

/** A line's request with its placeholders filled in. */
const resolvedLine = (request: string, resourceId: ReturnType<typeof resourceIds>): string => {
  try {
    return resolve(request, [], resourceId)
  } catch (err) {
    throw new ConfigError(`The request ${request} cannot be asked: ${(err as Error).message}`)
  }
}

/**
 * Records Drupal's answer to each line of the oracle. A line the config skips is left out.
 *
 * @param context - The recording, once every language is read.
 * @param cookieFor - Signs an account in and gives its session's cookie, for a line that names one.
 */
export const recordRequests = async (context: RecordContext, cookieFor?: (name: string) => Promise<string>): Promise<void> => {
  const { options, client, recorded, sanitizer } = context
  if (!options.oracle?.length) return
  const resourceId = resourceIds(context)
  const entries: Array<{ request: string, as?: string, status: number, headers: Record<string, string>, body: unknown }> = []
  const cookies = new Map<string, string>()
  const isPastLimit = requestLimits(context)
  for (const line of counted(context.progress, 'requests', options.oracle)) {
    // `@name` before a path asks for it as that account.
    const [as, request] = askedAs(line)
    const resolved = resolvedLine(request, resourceId)
    if (as && !cookies.has(as)) {
      // Asked as a visitor, the answer would be recorded as the account's.
      if (!cookieFor) throw new ConfigError(`The requests file asks as ${as}, and this recording signs no account in.`)
      cookies.set(as, await cookieFor(as))
    }
    // Drupal names the language it answered in, and how long a cache may keep the answer, which the oracle holds the
    // engine to.
    const answer = withoutToken(await client.get(resolved, as ? { cookie: cookies.get(as)! } : {}, ['content-language', ...CACHED]))
    const entry = context.skips.strip(answer)
    // What is left of an answer is none that Drupal gave, so a sanitized recording has none of it.
    if (sanitizer && entry?.status === SKIPPED) sanitizer.leaveOutRequest('skipped')
    if (sanitizer && JSON.stringify(entry?.body) !== JSON.stringify(answer.body)) {
      sanitizer.leaveOutRequest('dropped')
      continue
    }
    if (!entry || entry.status === SKIPPED) continue
    if (isPastLimit(resolved, answer)) {
      context.pastLimits.requests++
      sanitizer?.leaveOutRequest('limited')
      continue
    }
    entries.push({ request: resolved, ...(as ? { as } : {}), ...entry, ...(isSessionToken(resolved) ? { body: '<token>' } : {}) })
    if (as) continue
    // A type that refuses reads is recorded by its path, so the engine refuses it as Drupal does. A query refused
    // for what it asks, such as a filter on a field, says nothing of the plain path, so that is asked too.
    if (entry.status === 403 || entry.status === 405) {
      const [pathname, search] = resolved.split('?') as [string, string?]
      // The language stays with the oracle's read, which is the one the engine names it from.
      const plain = apart(search ? await client.get(pathname, {}, CACHED) : { ...entry, headers: Object.fromEntries(Object.entries(entry.headers).filter(([name]) => name !== 'content-language')) }, context.cache)
      if (plain.status === 403 || plain.status === 405) recorded[`GET ${pathname}`] = recorded[`GET ${pathname}`] || plain
    }
  }
  context.snapshot.recordOracle(READS, entries)
}

/**
 * Says how many of the oracle's reads are written. Sanitizing leaves some out, so it is for after that.
 *
 * @param context - The recording, once it holds all it will of them.
 */
export const logRequests = ({ options, snapshot, log }: Pick<RecordContext, 'options' | 'snapshot' | 'log'>): void => {
  if (!options.oracle?.length) return
  let count = 0
  snapshot.revise((file, body) => {
    if (file === READS) count = (body as unknown[]).length
    return body
  })
  log(`Recorded requests: ${count}`)
}
