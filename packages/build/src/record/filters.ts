/**
 * What Drupal answers a filter on each field of a type. It sends the requests and gives what the engine needs of the
 * answers. It writes nothing.
 */

import type { Document, TypeFilters } from 'decoupled-drupal-mock'
import type { RecordContext } from './context.ts'

/**
 * Asks Drupal for a filter on each field of a type, as a visitor and as the build. It keeps what the resources cannot
 * tell the engine: a field a visitor may not filter by, what a field must end with, and a path Drupal fails on. The
 * engine checks the rest of a path as Drupal's field resolver does.
 *
 * @param context - The recording.
 * @param href - The type's collection.
 * @param fields - The type's fields.
 * @param listable - Whether a visitor may list the type. One it may not list refuses every filter, which says nothing of its fields.
 */
export const probeFilters = async (context: Pick<RecordContext, 'client' | 'pathOf' | 'hasToken' | 'authorized'>, href: string, fields: Set<string>, listable: boolean): Promise<TypeFilters> => {
  const { client, pathOf, hasToken, authorized } = context
  const entry: TypeFilters = {}
  const ask = async (path: string, headers: Record<string, string>): Promise<{ status: number, detail: string }> => {
    const answer = await client.get(`${pathOf(href)}?filter%5B${encodeURIComponent(path)}%5D=x`, headers)
    return { status: answer.status, detail: String((answer.body as Document | undefined)?.errors?.[0]?.detail ?? '') }
  }
  // Drupal reads `id` on a content entity as a single-property field. A configuration entity takes anything below it.
  if ((await ask('id.decoupled_drupal_mock', authorized())).status === 200) entry.config = true
  for (const field of fields) {
    let answer = await ask(field, {})
    if (answer.status === 403 && listable) (entry.refused ??= []).push(field)
    if (answer.status === 403 && hasToken) answer = await ask(field, authorized())
    if (answer.status >= 500) (entry.failures ??= {})[field] = answer.detail
    if (answer.status !== 400) continue
    if (answer.detail.endsWith('does not exist.')) (entry.missing ??= []).push(field)
    const listed = /it must end with one of the following specifiers: (.+)\.$/.exec(answer.detail)?.[1]
    if (!listed) continue
    const specifiers = [...listed.matchAll(/`([^`]+)`/g)].map((match) => match[1]!)
    ;(entry.specifiers ??= {})[field] = specifiers
    for (const specifier of specifiers) {
      const specified = await ask(`${field}.${specifier}`, authorized())
      if (specified.status >= 500) (entry.failures ??= {})[`${field}.${specifier}`] = specified.detail
    }
  }
  return entry
}
