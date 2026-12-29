/**
 * Each language's JSON:API index: the order they are read in, and whether one can be recorded from. It writes nothing.
 */

import type { Document } from 'decoupled-drupal-mock'
import { ConfigError } from '../exit.ts'
import { splitLinks } from '../index-links.ts'
import type { IndexLinks } from '../index-links.ts'
import { SKIPPED } from '../site/client.ts'
import type { SiteAnswer, SiteClient } from '../site/client.ts'
import { SiteError } from '../site/errors.ts'

/** The links of an index: the ones to resource types, and the names of the ones a module added for something else. */
export interface SplitLinks { types: IndexLinks, others: string[] }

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

/**
 * Stops at an index that was not read for where it is, and not for what it answered.
 *
 * @param path - The path of the index.
 * @param answer - What it answered.
 * @throws {SiteError} When it is a redirect to another host, as a site has when `site` is not its main address.
 * @throws {ConfigError} When the config skips it.
 */
export const checkIndex = (path: string, { status, headers }: SiteAnswer): void => {
  if (status === SKIPPED) throw new ConfigError(`${path} is below a path of \`politeness.skipPaths\`, and nothing can be recorded without it.`)
  if (headers.location) throw new SiteError(`${path} answered ${status}, a redirect to ${new URL(headers.location).origin}, which is not the address in \`site\`. It was not followed. If that is the site, set \`site\` to it.`)
}

/** Reads every language's index, by its langcode. */
export const readIndexes = async (client: SiteClient, languages: Record<string, string>): Promise<Record<string, SiteAnswer>> => {
  const indexes: Record<string, SiteAnswer> = {}
  for (const [langcode, prefix] of indexOrder(languages)) {
    const index = indexes[langcode] = await client.get(indexPath(prefix))
    checkIndex(indexPath(prefix), index)
  }
  return indexes
}

/** The line that names a link of the index which is not followed, in the plan and in the log. */
export const notAType = (name: string): string => `  ${name}: not a type, not read`

/**
 * The types an index links, and the names of its other links.
 *
 * @param index - The index, as the site answered it.
 * @param langcode - The language it was asked in.
 * @param lang - That language's prefix with its slash, or nothing.
 * @param pathOf - Gives a link as a path on the site.
 * @returns The links, without the one to the index itself.
 * @throws {SiteError} When the answer is no index, or links a type in another language.
 */
export const linksOf = (index: SiteAnswer, langcode: string, lang: string, pathOf: (href: string) => string): SplitLinks => {
  if (index.status !== 200) throw new SiteError(`${lang}/jsonapi answered ${index.status}.`)
  // An installer or a login page also answers 200, and an empty dump would look like a build.
  if (!(index.body as Document | undefined)?.links) throw new SiteError(`${lang}/jsonapi is not a JSON:API index: is Drupal installed, with JSON:API on?`)
  const { types, others } = splitLinks((index.body as Document).links!, pathOf)
  // Following such a link would record one language as another.
  if (lang) {
    for (const [type, link] of Object.entries(types)) {
      if (!link?.href) continue
      const path = pathOf(link.href)
      if (!path.startsWith(`${lang}/`)) throw new SiteError(`${lang}/jsonapi links ${type} to ${path}, outside ${langcode}. Rebuild Drupal's caches and record again.`)
    }
  }
  return { types, others: Object.keys(others).sort() }
}
