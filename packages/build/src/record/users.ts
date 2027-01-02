/**
 * The accounts of a sanitized recording. They are read last of all types and each by its id, so that a site with many
 * accounts is asked for the few that are kept. It only reads, and logs counts and no name.
 */

import type { Document, Resource } from 'decoupled-drupal-mock'
import { mentionedAccounts } from '../sanitize/accounts.ts'
import type { SiteAnswer, SiteClient } from '../site/client.ts'
import type { VisitorRead } from './access.ts'
import { recordType } from './collections.ts'
import type { LanguageReading, RecordContext } from './context.ts'
import { firstPage, getSteady, TIMED_OUT } from './pages.ts'

/** The accounts that are kept, by their ids. */
export interface AccountsKept {
  /** All of them, with those that could not be read. */
  kept: ReadonlySet<string>
  /** The ones that the config names, which stay whatever refers to them. */
  named: ReadonlySet<string>
  /** Accounts that are not kept, read as a text can have the name or the address of one. They must not be written. */
  leftOut: Resource[]
}

/** What is to be read of the accounts. */
export interface UserRequest {
  /** The types that hold accounts and are not read yet. */
  types: string[]
  /** Whether a type holds accounts. */
  isAccount: (type: string) => boolean
  /** Whether what refers to an account is reason to keep it. */
  referenced: boolean
  /** The accounts to keep whatever refers to them, by their internal id. */
  named: number[]
  /** The accounts that anything read refers to, with what is left out. The ones that are not kept are read for the search. */
  mentioned: ReadonlySet<string>
}

const uidOf = ({ attributes }: Resource): string | undefined => attributes?.drupal_internal__uid === undefined ? undefined : String(attributes.drupal_internal__uid)

const onlyOf = ({ status, body }: SiteAnswer): Resource[] => {
  const { data } = Object(body) as Document
  return status === 200 && data ? [data as Resource].flat() : []
}

/** Finds the accounts a config names. The site is asked for one that nothing read so far has the id of. */
const findNamed = async ({ client, pathOf, authorized, log }: RecordContext, readings: LanguageReading[], { types, isAccount, named }: UserRequest, uids: ReadonlyMap<string, string | undefined>): Promise<string[]> => {
  const known = new Map([...uids].map(([id, uid]) => [uid, id]))
  for (const { resources } of readings) for (const [type, list] of Object.entries(resources)) if (isAccount(type)) for (const account of list) known.set(uidOf(account), account.id)
  const hrefs = types.flatMap((type) => readings.find(({ links }) => links[type])?.links[type]?.href ?? [])
  const found: string[] = []
  for (const uid of named) {
    let id = known.get(String(uid))
    for (const href of id === undefined ? hrefs : []) id ??= onlyOf(await client.get(`${pathOf(href)}?filter%5Bdrupal_internal__uid%5D=${uid}`, authorized()))[0]?.id
    if (id === undefined) log(`The account ${uid} of \`sanitize.users.named\` is not there, or this reader may not look it up, so it is not in the snapshot.`)
    else found.push(id)
  }
  return found
}

/** A client that asks for a visitor's path once, as an account's refusal is read for what it says after it is met. */
const remembering = (client: SiteClient): SiteClient => {
  const answers = new Map<string, SiteAnswer>()
  const get: SiteClient['get'] = async (path, headers = {}, ...rest) => {
    if (Object.keys(headers).length) return client.get(path, headers, ...rest)
    const answer = answers.get(path) ?? await client.get(path, headers, ...rest)
    answers.set(path, answer)
    return answer
  }
  return { ...client, get }
}

/**
 * Reads accounts as a visitor, each by its id. The first page of their collection is read too. It says whether a visitor
 * may list them, and whether the site names what it omits from a page.
 */
const asVisitor = ({ client, pathOf, broken }: RecordContext, langcode: string, href: string, ids: string[]): VisitorRead => async (omitted) => {
  const page = await firstPage({ client, broken }, langcode, href, `${pathOf(href)}?page%5Blimit%5D=50`, {}, [])
  if (!page) return TIMED_OUT
  if (page.status >= 500) broken?.push({ langcode, href, status: page.status, body: page.body })
  if (page.status !== 200) return page.status
  const omissions = (Object(page.body) as Document).meta?.omitted as { links?: Record<string, unknown> } | undefined
  const named = Object.keys(omissions?.links ?? {}).some((key) => key !== 'help')
  const seen: Resource[] = []
  for (const id of ids) {
    const read = onlyOf(await client.get(`${pathOf(href)}/${id}`))
    seen.push(...read)
    if (named && !read.length) omitted.add(id)
  }
  return seen
}

/**
 * Reads the accounts of one type in one language, as the build and then as a visitor. Where none is kept, what a visitor
 * is answered of the type is still recorded.
 */
const readType = async (context: RecordContext, reading: LanguageReading, type: string, ids: string[]): Promise<void> => {
  const { pathOf, authorized, log } = context
  const href = reading.links[type]?.href
  if (!href) return
  const client = remembering(context.client)
  const accounts: Resource[] = []
  const refused = new Map<number, number>()
  for (const id of ids) {
    const answer = await getSteady(client, `${pathOf(href)}/${id}`, authorized(), [])
    const read = onlyOf(answer)
    accounts.push(...read)
    if (!read.length) refused.set(answer.status, (refused.get(answer.status) ?? 0) + 1)
  }
  for (const [status, count] of refused) log(`  ${type}: ${count} of ${ids.length} accounts answered ${status}, left out`)
  reading.phantom[href] = new Set()
  await recordType({ ...context, client }, reading, type, href, accounts, asVisitor({ ...context, client }, reading.langcode, href, accounts.map(({ id }) => id)))
}

/** How many accounts are asked for at once. A list of JSON:API has no more. */
const AT_ONCE = 50

/** One key of the condition that a list of accounts is asked for by. */
const condition = (key: string, value: string): string => `filter%5Bids%5D%5Bcondition%5D${key}=${encodeURIComponent(value)}`

/** The query for the accounts with some ids. */
const byIds = (ids: string[]): string => [condition('%5Bpath%5D', 'id'), condition('%5Boperator%5D', 'IN'), ...ids.map((id) => condition('%5Bvalue%5D%5B%5D', id))].join('&')

/**
 * Reads accounts that are not kept, as the build and in one language. They are asked for many at a time, and by its id
 * where that list lacks one, as a visitor may read an account and not filter by it.
 */
const readLeftOut = async ({ client, pathOf, authorized, log }: RecordContext, readings: LanguageReading[], types: string[], ids: string[]): Promise<Resource[]> => {
  const accounts: Resource[] = []
  for (const type of types) {
    const collection = pathOf(readings.find(({ links }) => links[type])!.links[type]!.href)
    for (let at = 0; at < ids.length; at += AT_ONCE) {
      const some = ids.slice(at, at + AT_ONCE)
      const read = onlyOf(await client.get(`${collection}?${byIds(some)}`, authorized(), [], { probe: true })).filter(({ id }) => some.includes(id))
      const found = new Set(read.map(({ id }) => id))
      accounts.push(...read)
      for (const id of some) if (!found.has(id)) accounts.push(...onlyOf(await getSteady(client, `${collection}/${id}`, authorized(), [])))
    }
  }
  if (accounts.length) log(`Accounts that are not kept, read so that their names and addresses can be looked for: ${accounts.length}`)
  return accounts
}

/**
 * Reads the accounts that are kept: the ones that a resource refers to, and the ones that are named.
 *
 * @param context - The recording, once every other type is read and what is dropped is taken out.
 * @param request - Which accounts, and which types hold them.
 * @returns The accounts that are kept.
 */
export const readUsers = async (context: RecordContext, request: UserRequest): Promise<AccountsKept> => {
  const readings = Object.values(context.languages)
  const resources = readings.flatMap((reading) => Object.values(reading.resources).flat())
  const uids = mentionedAccounts(resources, request.isAccount)
  const named = new Set(await findNamed(context, readings, request, uids))
  const kept = new Set([...(request.referenced ? uids.keys() : []), ...named])
  // Drupal lists accounts by their UUID, and the mock lists them as the snapshot does.
  const ids = [...kept].sort()
  for (const type of request.types) for (const reading of readings) await readType(context, reading, type, ids)
  context.log(`Accounts kept: ${kept.size}${request.referenced ? ', which kept resources refer to or the config names' : ', which the config names'}`)
  const leftOut = await readLeftOut(context, readings, request.types, [...request.mentioned].filter((id) => !kept.has(id)).sort())
  return { kept, named, leftOut }
}
