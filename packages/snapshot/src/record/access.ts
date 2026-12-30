/**
 * What a reader may read of each type, held against everything the administrator read of it. A visitor is one reader, and
 * a signed-in account another. It only reads, and does not know how an account signs in.
 */

import type { Access, Document, Resource } from 'decoupled-drupal-mock'
import { SiteError } from '../site/errors.ts'
import type { LanguageReading, RecordContext } from './context.ts'
import { excluded } from './exclude.ts'
import { collect } from './pages.ts'
import { takeAccountCopies } from './phantoms.ts'

/** A JSON:API filter that every resource with a value at a path passes. */
export const isNotNull = (path: string): string => `filter%5Bdecoupled_drupal_mock%5D%5Bcondition%5D%5Bpath%5D=${encodeURIComponent(path)}&filter%5Bdecoupled_drupal_mock%5D%5Bcondition%5D%5Boperator%5D=IS%20NOT%20NULL`

/** The attribute and relationship names a set of resources carries. */
export const fieldNames = (resources: Resource[]): Set<string> => new Set(resources.flatMap((resource) => [...Object.keys(resource.attributes || {}), ...Object.keys(resource.relationships || {})]))

/** Whether a reader's filter that holds for every resource answers nothing: JSON:API's query guard, for a type no module lets them filter. */
export const unfilterable = async ({ client, pathOf }: Pick<RecordContext, 'client' | 'pathOf'>, href: string, headers: Record<string, string> = {}): Promise<boolean> => {
  const filtered = await client.get(`${pathOf(href)}?${isNotNull('id')}`, headers)
  const data = (filtered.body as { data?: unknown[] } | undefined)?.data
  return filtered.status === 200 && Array.isArray(data) && !data.length
}

/** Reads a type as a visitor or an account in another way than page by page. It gives what `collect` does. */
export type VisitorRead = (omitted: Set<string>) => Promise<Resource[] | number>

/** Takes the requests for why Drupal refuses each resource of a type, to send them once it is known that the type stays. */
export type AskLater = (ask: () => Promise<Record<string, string[]>>) => void

/** Why Drupal refuses each resource, where it says: each reason with the ids it is given for. */
const refusalsOf = async ({ client, pathOf }: RecordContext, href: string, unseen: Resource[], headers: Record<string, string>): Promise<Record<string, string[]>> => {
  const refusals: Record<string, string[]> = {}
  for (const { id } of unseen) {
    const refusal = await client.get(`${pathOf(href)}/${id}`, headers)
    const detail = (refusal.body as Document | undefined)?.errors?.[0]?.detail
    if (refusal.status === 403 && detail) (refusals[detail] ??= []).push(id)
  }
  const details = Object.keys(refusals)
  // One reason for all of them needs no list of them. The engine gives the bare refusal without being told.
  if (details.length === 1) refusals[details[0]!] = []
  delete refusals['The current user is not allowed to GET the selected resource.']
  return refusals
}

/**
 * What a reader may read of a type, against everything the administrator read of it, or nothing when it is all.
 *
 * @param context - The recording.
 * @param langcode - The language it is read in.
 * @param href - The type's collection.
 * @param full - What the administrator read.
 * @param headers - The reader's credentials, or none for a visitor.
 * @param read - Reads the type as that reader. The whole collection by default.
 * @param later - Takes the requests for the refusals where the reader gets none of the type, as such a type can be dropped.
 *   They are one for each resource, and are sent at once by default.
 */
export const accessTo = async (context: RecordContext, langcode: string, href: string, full: Resource[], headers: Record<string, string>, read: VisitorRead = (omitted) => collect(context, langcode, href, headers, omitted), later?: AskLater): Promise<Access | undefined> => {
  const omitted = new Set<string>()
  const answer = await read(omitted)
  // A session that ended says nothing of what its account may read.
  if (answer === 401 && headers.cookie) throw new SiteError(`GET ${context.pathOf(href)} answered 401 to a signed-in account: its session ended before the recording was done with it.`)
  if (typeof answer === 'number') return { forbidden: true }
  const entry: Access = {}
  const seen = answer.filter((resource) => !excluded(resource, context.exclusion))
  const ids = new Set(seen.map((resource) => resource.id))
  const unseen = full.filter((resource) => !ids.has(resource.id))
  const reading = context.languages[langcode]
  // A phantom is refused to a reader unless it is named here.
  const phantoms = reading?.phantom[href]
  if (unseen.length || (phantoms?.size && seen.some(({ id }) => phantoms.has(id)))) entry.visible = [...ids]
  // A field the administrator reads and the reader does not, such as revision_log.
  const names = fieldNames(seen)
  const hidden = [...fieldNames(full)].filter((name) => !names.has(name))
  if (hidden.length && seen.length) entry.hidden = hidden
  // A field the reader reads of some resources and not of others, such as an address its owner alone reads.
  const byId = new Map([...full.map((resource) => [resource.id, resource] as const), ...reading?.copies[href] ?? []])
  for (const resource of seen) {
    const own = fieldNames([resource])
    const withheld = [...fieldNames([byId.get(resource.id) ?? resource])].filter((name) => !own.has(name) && !hidden.includes(name))
    if (withheld.length) (entry.withheld ??= {})[resource.id] = withheld
  }
  if (seen.length && await unfilterable(context, href, headers)) entry.unfilterable = true
  if (omitted.size) entry.omitted = [...omitted]
  // Why Drupal refuses each one, where it says. It refuses configuration of a type for one reason, so one is asked.
  const config = full.some((resource) => 'dependencies' in (resource.attributes || {}))
  const ask = (): Promise<Record<string, string[]>> => refusalsOf(context, href, config ? unseen.slice(0, 1) : unseen, headers)
  if (later && unseen.length && !seen.length) {
    // It keeps its place in the entry.
    const refusals = entry.refusals = {}
    later(async () => Object.assign(refusals, await ask()))
    return entry
  }
  const refusals = await ask()
  if (Object.keys(refusals).length) entry.refusals = refusals
  return Object.keys(entry).length ? entry : undefined
}

/**
 * Reads what a signed-in account may read of each type of a language.
 *
 * @param context - The recording.
 * @param reading - The language, once the administrator and a visitor have read it.
 * @param headers - The account's credentials.
 */
export const accessOf = async (context: RecordContext, reading: LanguageReading, headers: Record<string, string>): Promise<Record<string, Access>> => {
  const { client, pathOf } = context
  const read: Record<string, Access> = {}
  for (const [type, resources] of Object.entries(reading.listed)) {
    const { href } = reading.links[type]!
    let seen: Resource[] = []
    const entry = await accessTo(context, reading.langcode, href, resources.filter((resource) => !reading.phantom[href]?.has(resource.id)), headers, async (omitted) => {
      const answer = await collect(context, reading.langcode, href, headers, omitted)
      if (typeof answer !== 'number') seen = answer
      return answer
    })
    takeAccountCopies(context, reading, type, href, seen)
    if (entry) read[type] = entry
    // Which of the fields a visitor may not filter by the account may not either.
    for (const field of reading.filters[type]?.refused || []) {
      if ((await client.get(`${pathOf(href)}?filter%5B${encodeURIComponent(field)}%5D=x`, headers)).status === 403) ((read[type] ??= {}).unsortable ??= []).push(field)
    }
  }
  return read
}
