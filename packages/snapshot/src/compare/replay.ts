// Replays recorded requests against the mock, and says where an answer first differs from the site's. It sets aside what
// the replay in packages/engine/test/oracle.test.ts does. It must not print, send a request or give a value of a body.
import { comparable } from 'decoupled-drupal-mock/testing'
import { hasTelephone } from '../sanitize/looks.ts'
import type { RecordedRead } from './answers.ts'
import { inAskedLanguage } from './other-language.ts'
import type { Addresses } from './other-language.ts'

/** What the replay needs of the mock, so a test can replace it. */
export interface Answerer {
  handle: (method: string, url: string, headers: Record<string, string>) => { status: number, headers: Record<string, string>, body?: unknown }
  tokenFor: (name: string) => { access: string }
}

/** Where an answer first differs: `kind` is the same for every answer that differs alike, and `detail` is of this one. */
export interface Difference { kind: string, detail: string }

export interface Mismatch extends Difference { read: RecordedRead }

export interface Replayed {
  matched: number
  /** How many of those are held to the status and headers alone. */
  withoutBody: number
  /** How many are empty lists that differ in the language of their links alone. They are in neither of the others. */
  inOtherLanguage: number
  /** How many answers, matched or not, are compared without what the site said it omits. */
  withoutOmitted: number
  mismatches: Mismatch[]
}

const kindOf = (value: unknown): string => value === undefined ? 'nothing' : value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value
const withArticle = (kind: string): string => /^(null|nothing)$/.test(kind) ? kind : `${/^[ao]/.test(kind) ? 'an' : 'a'} ${kind}`

const UUID = /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i

/** A key as it is printed. One that is an id, a telephone number or a text can be a value of the site. */
const keyLabel = (key: string): string => UUID.test(key) ? '<id>' : /^[\w.:-]+$/.test(key) && !hasTelephone(key) ? key : '<key>'

/** The type of a resource, when it can be printed as it is. */
const typeOf = ({ type, id }: Record<string, unknown>): string | undefined => typeof type === 'string' && typeof id === 'string' && /^[\w-]+$/.test(type) && keyLabel(type) === type ? type : undefined

/** A place in a body: the path to it, and the type of the resource it is in. */
interface Place { path: string, type?: string }

const labelOf = ({ path, type }: Place): string => `${path || 'the body'}${type ? ` of ${type}` : ''}`
/** The same place in every resource of a list. */
const anywhere = (place: Place): string => labelOf({ ...place, path: place.path.replace(/\[\d+\]/g, '[]') })

/** A member of an object, and not what it inherits: every object has a `__proto__`. */
const memberOf = (object: Record<string, unknown>, key: string): unknown => Object.hasOwn(object, key) ? object[key] : undefined

/** The first place where two values differ. The order of keys says nothing, and that of a list does. */
const differenceOf = (site: unknown, mock: unknown, place: Place): Difference | undefined => {
  const kinds = [kindOf(site), kindOf(mock)] as [string, string]
  if (kinds[0] !== kinds[1]) {
    const lacks = kinds[0] === 'nothing' ? 'not in the site' : kinds[1] === 'nothing' ? 'not in the mock' : ''
    return { kind: `${anywhere(place)}, ${lacks || kinds.join(' to ')}`, detail: `${labelOf(place)}: the site has ${withArticle(kinds[0])} and the mock ${withArticle(kinds[1])}` }
  }
  if (Array.isArray(site) && Array.isArray(mock)) {
    if (site.length !== mock.length) return { kind: `${anywhere(place)}, another length`, detail: `${labelOf(place)}: the site has ${site.length} and the mock ${mock.length}` }
    for (const [at, item] of site.entries()) {
      const found = differenceOf(item, mock[at], { ...place, path: `${place.path}[${at}]` })
      if (found) return found
    }
    return undefined
  }
  if (kinds[0] === 'object') {
    const [a, b] = [site, mock] as [Record<string, unknown>, Record<string, unknown>]
    const type = typeOf(a) ?? place.type
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const found = differenceOf(memberOf(a, key), memberOf(b, key), { path: [place.path, keyLabel(key)].filter(Boolean).join('.'), ...(type ? { type } : {}) })
      if (found) return found
    }
    return undefined
  }
  return site === mock ? undefined : { kind: `${anywhere(place)}, another ${kinds[0]}`, detail: `${labelOf(place)}: the mock has another ${kinds[0]}` }
}

/** The fields a `vary` header names, in one order. Drupal can name one twice, as its exception page names the consumer. */
const fieldsIn = (vary = ''): string => [...new Set(vary.split(',').map((field) => field.trim().toLowerCase()).filter(Boolean))].sort().join()

/** The headers the recording kept. An answer that was recorded with its lifetime had no `vary` when it names none. */
const headerDifference = (site: Record<string, string>, mock: Record<string, string>): Difference | undefined => {
  const name = ['content-language', 'cache-control', 'expires'].find((header) => site[header] && site[header] !== mock[header])
    ?? (site['cache-control'] && fieldsIn(site.vary) !== fieldsIn(mock.vary) ? 'vary' : undefined)
  const shown = (value: string | undefined): string => value ? `\`${value}\`` : 'none'
  return name === undefined ? undefined : { kind: `the header ${name}`, detail: `the header ${name}: ${shown(site[name])} from the site and ${shown(mock[name])} from the mock` }
}

/** A page of Drupal's is themed and the mock's is not. The recording of a token has no token. So a text is not compared. */
const isText = ({ body }: RecordedRead): boolean => typeof body === 'string'

type Members = Record<string, unknown>
const membersOf = (value: unknown): Members | undefined => typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Members : undefined

/**
 * The site's answer without `meta.omitted`, or nothing when it has none or the mock has one to compare it with. Drupal names
 * there what the reader may not see, only with `jsonapi.debug` on. A `meta` with nothing else in it goes too, as the mock's.
 */
const withoutOmitted = (site: unknown, mock: unknown): Members | undefined => {
  const [document, given] = [membersOf(site), membersOf(membersOf(mock)?.meta)]
  const meta = membersOf(document?.meta)
  if (!document || !meta || !('omitted' in meta) || (given && 'omitted' in given)) return undefined
  const { omitted: _omitted, ...others } = meta
  const { meta: _meta, ...rest } = document
  return Object.keys(others).length || given ? { ...rest, meta: others } : rest
}

/** Compares one answer. A request whose answer is compared without what the site omits is added to `unnamed`. */
const compareAnswer = (mock: Answerer, read: RecordedRead, unnamed = new Set<RecordedRead>()): Difference | undefined => {
  let headers: Record<string, string> = {}
  try {
    if (read.as) headers = { authorization: `Bearer ${mock.tokenFor(read.as).access}` }
  } catch {
    return { kind: 'the account', detail: 'the snapshot has no account of that name' }
  }
  let answer: ReturnType<Answerer['handle']>
  try {
    answer = mock.handle('GET', read.request, headers)
  } catch {
    return { kind: 'the mock failed', detail: 'the mock failed at this request' }
  }
  if (answer.status !== read.status) return { kind: `status, ${read.status} to ${answer.status}`, detail: `status: the site answered ${read.status} and the mock ${answer.status}` }
  // What the mock sends is JSON, which leaves out a key without a value.
  const sent = answer.body === undefined ? undefined : JSON.parse(JSON.stringify(answer.body)) as unknown
  const cut = withoutOmitted(read.body, sent)
  if (cut) unnamed.add(read)
  return (isText(read) ? undefined : differenceOf(comparable(cut ?? read.body), comparable(sent), { path: '' })) ?? headerDifference(read.headers ?? {}, answer.headers)
}

/**
 * Sends each recorded request to the mock and holds its answer against the site's.
 *
 * @param mock - The mock, with the snapshot in it.
 * @param reads - The recorded requests. One with an account is asked as that account, and any other as a visitor.
 * @param addresses - The languages of the site.
 */
export const replay = (mock: Answerer, reads: RecordedRead[], addresses: Addresses): Replayed => {
  const unnamed = new Set<RecordedRead>()
  const all = reads.map((read) => ({ read, found: compareAnswer(mock, read, unnamed) }))
  // An answer that is the mock's but for the prefix of its links has no other difference to tell of.
  const compared = all.filter(({ read, found }) => !found || !inAskedLanguage(read, addresses).some((moved) => !compareAnswer(mock, moved)))
  const matched = compared.filter(({ found }) => !found)
  return {
    matched: matched.length,
    withoutBody: matched.filter(({ read }) => isText(read)).length,
    inOtherLanguage: all.length - compared.length,
    withoutOmitted: unnamed.size,
    mismatches: compared.flatMap(({ read, found }) => found ? [{ read, ...found }] : []),
  }
}
