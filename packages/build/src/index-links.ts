/**
 * The links of a JSON:API index: which lead to a resource type, and which a module added for something else. What records
 * a site and what compares two snapshots both ask here, so it reads and writes nothing.
 */

/** What an index links, by type. */
export type IndexLinks = Record<string, { href: string } | null>

/** A link as JSON:API Hypermedia writes it. */
interface ModuleLink { href?: string, meta?: { linkParams?: { rel?: string | string[] } } }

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

/**
 * Splits the links of an index into the ones to types and the others. The one to the index itself is in neither.
 *
 * @param links - The links, by name.
 * @param pathOf - Gives a link as a path on the site.
 */
export const splitLinks = (links: object, pathOf: (href: string) => string): { types: IndexLinks, others: IndexLinks } => {
  const all = Object.entries(links as IndexLinks).filter(([name]) => name !== 'self')
  const pick = (ofTypes: boolean): IndexLinks => Object.fromEntries(all.filter(([name, link]) => isTypeLink(name, link, pathOf) === ofTypes))
  return { types: pick(true), others: pick(false) }
}
