/**
 * The count of what a build sent: how many requests of each method and path family left. It is told of each request by
 * the client, and sends nothing.
 *
 * A family is the method and the path, with what tells one resource or one value from another generalised:
 * - A path is taken below the site's base URL. One elsewhere keeps its origin, such as a token URL on another host.
 * - A segment that is a uuid becomes `{uuid}`, and one of digits alone becomes `{id}`.
 * - A segment of 40 or more letters, digits, dashes and underscores becomes `{value}`, as it may be a token.
 * - Everything below the site's public files directory becomes `{file}`. So does the path of a request for a public file
 *   that the site redirects to another place, as the name of the file can be in it. Neither keeps its query then.
 * - The query keeps the names of its parameters, up to the first bracket, once each and sorted. It keeps no value.
 *   `?filter[title]=x&page[limit]=50` becomes `?filter&page`.
 *
 * Everything else stays as it is: the language prefix, and the names of types, menus, views and displays.
 */

import { PUBLIC_PATH } from '../public-path.ts'
import { nameOf } from './errors.ts'

/** One family of requests, and how many were sent. */
export interface LedgerEntry {
  method: string
  path: string
  count: number
}

export interface Ledger {
  /** Counts a request that is about to leave. `files` is the folder the public files are in, for a request for one. */
  count: (method: string, url: string, files?: string) => void
  /** A copy of the counts, in the order each family was first sent. */
  entries: () => LedgerEntry[]
}

const UUID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i

const generalised = (segment: string): string => {
  if (UUID.test(segment)) return '{uuid}'
  if (/^\d+$/.test(segment)) return '{id}'
  return /^[\w-]{40,}$/.test(segment) ? '{value}' : segment
}

/**
 * The path family of a URL.
 *
 * @param base - The site's URL, with no trailing slash.
 * @param url - The full URL of the request.
 * @param files - The folder the public files are in, for a request for one. Nothing of its path is named, wherever a
 *   redirect leads.
 */
export const familyOf = (base: string, url: string, files?: string): string => {
  const site = new URL(base)
  const { origin, pathname, searchParams } = new URL(url)
  const root = site.pathname.replace(/\/+$/, '')
  const onSite = origin === site.origin && (!root || pathname === root || pathname.startsWith(`${root}/`))
  const path = onSite ? pathname.slice(root.length) || '/' : `${origin}${pathname}`
  if (files !== undefined) return onSite ? `${path.startsWith(files) ? files : '/'}{file}` : `${origin}/{file}`
  const at = path.indexOf(PUBLIC_PATH)
  const family = at >= 0 ? `${path.slice(0, at)}${PUBLIC_PATH}{file}` : path.split('/').map(generalised).join('/')
  const names = [...new Set([...searchParams.keys()].map((name) => name.split('[')[0]!))].sort()
  return names.length ? `${family}?${names.join('&')}` : family
}

/**
 * A request as an error names it: its method and its path, or the family of one for a public file.
 *
 * @param base - The site's URL, with no trailing slash.
 * @param method - The method.
 * @param url - The full URL of the request.
 * @param files - The folder the public files are in, for a request for one.
 */
export const requestName = (base: string, method: string, url: string, files?: string): string => files === undefined ? nameOf(method, url) : `${method} ${familyOf(base, url, files)}`

/**
 * Starts an empty ledger.
 *
 * @param base - The site's URL, with no trailing slash.
 */
export const createLedger = (base: string): Ledger => {
  const families = new Map<string, LedgerEntry>()
  return {
    count: (method, url, files) => {
      const path = familyOf(base, url, files)
      const entry = families.get(`${method} ${path}`)
      if (entry) entry.count++
      else families.set(`${method} ${path}`, { method, path, count: 1 })
    },
    entries: () => [...families.values()].map((entry) => ({ ...entry })),
  }
}

const isRead = ({ method }: LedgerEntry): boolean => method === 'GET' || method === 'HEAD'

/** A path cut to its first two segments. An origin, which a path off the site keeps, is not one of them. */
const start = (path: string): string => {
  const [, origin, rest] = /^(https?:\/\/[^/]+)?([^?]*)/.exec(path)!
  const segments = rest!.split('/')
  return `${origin ?? ''}${segments.slice(0, 3).join('/')}${segments.length > 3 ? '/...' : ''}`
}

const rowOf = (count: number, name: string): string => `${String(count).padStart(7)}  ${name}`

/**
 * The counts as a short table to print. A site has hundreds of read families, so those are put together by the start of
 * their path. Anything that is not a read keeps its whole path.
 *
 * @param entries - The counts.
 * @returns A line for each row, or none when nothing was sent.
 */
export const tableOf = (entries: LedgerEntry[]): string[] => {
  const rows = new Map<string, number>()
  for (const entry of entries) {
    const name = `${entry.method.padEnd(6)}  ${isRead(entry) ? start(entry.path) : entry.path}`
    rows.set(name, (rows.get(name) ?? 0) + entry.count)
  }
  return rows.size ? ['Requests sent:', ...[...rows].map(([name, count]) => rowOf(count, name))] : []
}

/** The requests that a config skips, each family with its whole path, as there are few. */
export const skippedTable = (entries: LedgerEntry[]): string[] =>
  entries.length ? ['Not sent, as what they ask for is left out:', ...entries.map(({ method, path, count }) => rowOf(count, `${method.padEnd(6)}  ${path}`))] : []

/** How many requests only read, and how many did not. */
export const totalsOf = (entries: LedgerEntry[]): { reads: number, others: number } => {
  const sum = (some: LedgerEntry[]): number => some.reduce((total, { count }) => total + count, 0)
  return { reads: sum(entries.filter(isRead)), others: sum(entries.filter((entry) => !isRead(entry))) }
}
