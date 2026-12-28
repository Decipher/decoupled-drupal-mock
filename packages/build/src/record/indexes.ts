/**
 * Each language's JSON:API index: the order they are read in, and whether one can be recorded from. It writes nothing.
 */

import type { Document } from 'decoupled-drupal-mock'
import type { SiteAnswer, SiteClient } from '../site/client.ts'
import { SiteError } from '../site/errors.ts'

/** What an index links, by type. */
export type IndexLinks = Record<string, { href: string } | null>

/** The path of the index under a language's prefix. */
export const indexPath = (prefix: string): string => `${prefix ? `/${prefix}` : ''}/jsonapi`

/**
 * The languages in the order their indexes are read, each a langcode and its prefix.
 *
 * A prefixed language's index is read before the default's. Drupal's dynamic page cache keeps a visitor's `/jsonapi`
 * without the language it was asked in, so after it `/es/jsonapi` answers with the English links.
 *
 * @param languages - Langcode to URL prefix.
 */
export const indexOrder = (languages: Record<string, string>): Array<[string, string]> => Object.entries(languages).sort(([, a], [, b]) => Number(!a) - Number(!b))

/** Reads every language's index, by its langcode. */
export const readIndexes = async (client: SiteClient, languages: Record<string, string>): Promise<Record<string, SiteAnswer>> => {
  const indexes: Record<string, SiteAnswer> = {}
  for (const [langcode, prefix] of indexOrder(languages)) {
    indexes[langcode] = await client.get(indexPath(prefix))
  }
  return indexes
}

/**
 * The types an index links.
 *
 * @param index - The index, as the site answered it.
 * @param langcode - The language it was asked in.
 * @param lang - That language's prefix with its slash, or nothing.
 * @param pathOf - Gives a link as a path on the site.
 * @returns The links.
 * @throws {SiteError} When the answer is no index, or links another language.
 */
export const linksOf = (index: SiteAnswer, langcode: string, lang: string, pathOf: (href: string) => string): IndexLinks => {
  if (index.status !== 200) throw new SiteError(`${lang}/jsonapi answered ${index.status}.`)
  // An installer or a login page also answers 200, and an empty dump would look like a build.
  if (!(index.body as Document | undefined)?.links) throw new SiteError(`${lang}/jsonapi is not a JSON:API index: is Drupal installed, with JSON:API on?`)
  const links = ((index.body as Document).links || {}) as IndexLinks
  // Following such a link would record one language as another.
  if (lang) {
    for (const [type, link] of Object.entries(links)) {
      if (type === 'self' || !link?.href) continue
      const path = pathOf(link.href)
      if (!path.startsWith(`${lang}/`)) throw new SiteError(`${lang}/jsonapi links ${type} to ${path}, outside ${langcode}. Rebuild Drupal's caches and build again.`)
    }
  }
  return links
}
