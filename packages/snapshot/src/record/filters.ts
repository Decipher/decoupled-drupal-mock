/**
 * What Drupal answers a filter on each field of a type. It sends the requests and gives what the engine needs of the
 * answers. It writes nothing.
 */

import type { Document, Resource, TypeFilters } from 'decoupled-drupal-mock'
import { fieldNames } from './access.ts'
import type { RecordContext } from './context.ts'
import { ASK_ALL } from './failing-probes.ts'
import type { FailingProbes, ProbePath, SparedType } from './failing-probes.ts'

/** What Drupal answered a query: its status, the first error's words, and how many resources a list had. */
export interface Answer { status: number, detail: string, count?: number }

/** A path that a filter may go by on configuration alone. Drupal reads `id` on a content entity as a single-property field. */
export const BELOW_ID = 'id.decoupled_drupal_mock'

/** The query that filters a collection by one value. */
export const filterBy = (path: string, value: string): string => `filter%5B${encodeURIComponent(path)}%5D=${value}`

/** What Drupal says a path must end with, when it refuses one for ending too soon. */
export const specifiersIn = ({ status, detail }: Answer): string[] | undefined => {
  const listed = status === 400 ? /it must end with one of the following specifiers: (.+)\.$/.exec(detail)?.[1] : undefined
  return listed === undefined ? undefined : [...listed.matchAll(/`([^`]+)`/g)].map((match) => match[1]!)
}

/**
 * Asks Drupal for a filter on each field of a type, as a visitor and as the build. It keeps what the resources cannot
 * tell the engine: a field a visitor may not filter by, what a field must end with, and a path Drupal fails on. The
 * engine checks the rest of a path as Drupal's field resolver does.
 *
 * @param context - The recording.
 * @param type - The resource type.
 * @param href - Its collection.
 * @param full - What the build read of it, whose fields are asked for.
 * @param listable - Whether a visitor may list the type. One it may not list refuses every filter, which says nothing of its fields.
 * @param asked - Takes what a visitor was answered for each field, and what the build was for `BELOW_ID`.
 * @returns What it learned, and what it knows of the filters of the type that fail.
 */
export const probeFilters = async (context: Pick<RecordContext, 'client' | 'pathOf' | 'hasToken' | 'authorized'> & { failing: FailingProbes | undefined }, type: string, href: string, full: Resource[], listable: boolean, asked: Map<string, Answer>): Promise<{ entry: TypeFilters, spared: SparedType }> => {
  const { client, pathOf, hasToken, authorized, failing } = context
  const entry: TypeFilters = {}
  const ask = async (path: string, headers: Record<string, string>): Promise<Answer> => {
    const answer = await client.get(`${pathOf(href)}?${filterBy(path, 'x')}`, headers, [], { probe: true })
    return { status: answer.status, detail: String((answer.body as Document | undefined)?.errors?.[0]?.detail ?? '') }
  }
  // A configuration entity takes anything below its id.
  const below = await ask(BELOW_ID, authorized())
  asked.set(BELOW_ID, below)
  if (below.status === 200) entry.config = true
  const spared = failing?.of(type, full, !!entry.config) ?? ASK_ALL
  const fail = (path: ProbePath, detail: string): void => { (entry.failures ??= {})[[path.field, path.specifier].filter(Boolean).join('.')] = detail }
  /** Whether a filter need not be sent. What the site said to one like it is kept for it too. */
  const isTold = (path: ProbePath): boolean => {
    const told = spared.foretold(path)
    if (told?.detail !== undefined) fail(path, told.detail)
    return !!told
  }
  const failed = (path: ProbePath, detail: string): void => {
    fail(path, detail)
    spared.failed(path, detail)
  }
  for (const field of fieldNames(full)) {
    if (isTold({ field })) continue
    let answer = await ask(field, {})
    asked.set(field, answer)
    if (answer.status === 403 && listable) (entry.refused ??= []).push(field)
    if (answer.status === 403 && hasToken) answer = await ask(field, authorized())
    if (answer.status >= 500) failed({ field }, answer.detail)
    if (answer.status !== 400) continue
    if (answer.detail.endsWith('does not exist.')) (entry.missing ??= []).push(field)
    const specifiers = specifiersIn(answer)
    if (!specifiers) continue
    ;(entry.specifiers ??= {})[field] = specifiers
    for (const specifier of specifiers) {
      const path = { field, specifier, specifiers }
      if (isTold(path)) continue
      const specified = await ask(`${field}.${specifier}`, authorized())
      if (specified.status >= 500) failed(path, specified.detail)
    }
  }
  return { entry, spared }
}
