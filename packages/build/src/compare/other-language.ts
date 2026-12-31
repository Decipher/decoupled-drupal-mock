// An answer that Drupal gives for the wrong language: an empty list whose links are under the prefix of another one. It was
// seen on a real site, in a list asked for with one prefix after the same list with another. That Drupal caches such a
// list without its language is a guess that nothing here has shown. It is given values and returns what it found.
import type { Manifest } from 'decoupled-drupal-mock'
import { isFields } from '../sanitize/document.ts'
import type { RecordedRead } from './answers.ts'

/** What a snapshot says of its site's addresses. */
export type Addresses = Pick<Manifest, 'origin' | 'languages' | 'defaultLanguage'>

const baseOf = (origin: string, prefix: string): string => `${origin}${prefix ? `/${prefix}` : ''}/jsonapi`

/** A link with its address below another base, or the same link where it is not below the one given. */
const moved = (link: unknown, from: string, to: string): unknown => {
  const { href } = Object(link) as { href?: unknown }
  return typeof href === 'string' && /^(?:[/?]|$)/.test(href.slice(from.length)) && href.startsWith(from) ? { ...link as object, href: `${to}${href.slice(from.length)}` } : link
}

/**
 * The language that a request is for, and the prefix of the links in its answer. As in the mock, the longest prefix goes
 * first, and a request without one gets links without one.
 */
const askedOf = (request: string, { languages, defaultLanguage }: Addresses): [langcode: string, prefix: string] =>
  Object.entries(languages).sort((a, b) => b[1].length - a[1].length).find(([, prefix]) => prefix && request.startsWith(`/${prefix}/`)) ?? [defaultLanguage, '']

/**
 * The recorded answer to an empty list as it would be with its links under the prefix that was asked for, once for each
 * other language of the site. There is none for any other answer.
 *
 * @param read - The recorded request.
 * @param addresses - The languages of the site.
 */
export const inAskedLanguage = (read: RecordedRead, addresses: Addresses): RecordedRead[] => {
  const { data, links } = Object(read.body) as { data?: unknown, links?: unknown }
  if (!Array.isArray(data) || data.length || !isFields(links)) return []
  const { origin, languages } = addresses
  const [asked, own] = askedOf(read.request, addresses)
  return Object.entries(languages).filter(([langcode]) => langcode !== asked).map(([, prefix]) => ({
    ...read,
    body: { ...read.body as object, links: Object.fromEntries(Object.entries(links).map(([name, link]) => [name, moved(link, baseOf(origin, prefix), baseOf(origin, own))])) },
  }))
}
