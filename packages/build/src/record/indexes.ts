/**
 * Each language's JSON:API index: the order they are read in, and whether one can be recorded from. It writes nothing.
 */

import type { Document } from 'decoupled-drupal-mock'
import { ConfigError } from '../exit.ts'
import { SKIPPED } from '../site/client.ts'
import type { SiteAnswer, SiteClient } from '../site/client.ts'
import { SiteError } from '../site/errors.ts'

/** What an index links, by type. */
export type IndexLinks = Record<string, { href: string } | null>

/** The links of an index: the ones to resource types, and the names of the ones a module added for something else. */
export interface SplitLinks { types: IndexLinks, others: string[] }

/** A link as JSON:API Hypermedia writes it. */
interface ModuleLink { href?: string, meta?: { linkParams?: { rel?: string | string[] } } }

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

/**
 * Whether a link of an index leads to a resource type, as far as the index tells.
 *
 * The name does not tell. Commerce API names a type `currency`, and the menu items module names a link that is none
 * `menu_items--main`. Drupal gives the link of a type its own name for a relation, and does not write a relation that is
 * the name. So one with another relation is no type's, and neither is one that leads out of JSON:API. Any other is taken
 * for a type until it is read.
 */
const isTypeLink = (name: string, link: ModuleLink | null, pathOf: (href: string) => string): boolean => {
  if (!link?.href) return true
  const { rel } = link.meta?.linkParams ?? {}
  return (rel === undefined || [rel].flat().includes(name)) && /^(?:\/[^/]+)?\/jsonapi\/./.test(pathOf(link.href))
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
  const links = Object.entries((index.body as Document).links as IndexLinks).filter(([name]) => name !== 'self')
  const types = links.filter(([name, link]) => isTypeLink(name, link, pathOf))
  // Following such a link would record one language as another.
  if (lang) {
    for (const [type, link] of types) {
      if (!link?.href) continue
      const path = pathOf(link.href)
      if (!path.startsWith(`${lang}/`)) throw new SiteError(`${lang}/jsonapi links ${type} to ${path}, outside ${langcode}. Rebuild Drupal's caches and build again.`)
    }
  }
  return { types: Object.fromEntries(types), others: links.filter((link) => !types.includes(link)).map(([name]) => name).sort() }
}
