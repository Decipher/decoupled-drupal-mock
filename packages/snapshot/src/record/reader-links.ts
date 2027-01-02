/**
 * The links of a resource that a snapshot shares between its readers. A module such as JSON:API Hypermedia lets the links
 * of a resource depend on who asks, and a snapshot has one copy of it. So an administrator's copy gets the links that a
 * visitor's has. It sends no request and writes nothing.
 */

import type { Resource } from 'decoupled-drupal-mock'

type Links = Record<string, { href?: string } | null>

/** The links that core makes of the copy itself. They name the revision that the copy holds, so they stay with it. */
const OF_RESOURCE = ['self']
const OF_RELATIONSHIP = ['self', 'related']

/**
 * The links to other revisions that core adds beside `self`, in `ResourceObject::buildLinksFromEntity()`. It goes by the
 * type and by which revision the copy is, and never by who asks.
 */
const TO_REVISIONS = ['latest-version', 'working-copy']

/** The name that a link was given. Where a resource has several of one name, Drupal puts a hash after each, another one in every answer. */
const nameOf = (key: string): string => key.replace(/--[A-Za-z0-9]{7}$/, '')

const namesOf = (links: Links): string[] => Object.keys(links).map(nameOf)

/** The names of the links that there are fewer of than before. */
const lostOf = (before: Links, after: Links): string[] => {
  const left = namesOf(after)
  return namesOf(before).filter((name) => {
    const index = left.indexOf(name)
    if (index >= 0) left.splice(index, 1)
    return index < 0
  })
}

/** An address without the number of the revision that it names. */
const ofAnyRevision = (href: string): string => href.replace(/(\bresourceVersion=id(?::|%3A))\d+/i, '$1')

const addressesOf = (links: Links, name: string): string[] => Object.entries(links).flatMap(([key, link]) => nameOf(key) === name && link?.href ? [link.href] : [])

/**
 * The address that the copy has for a link of the visitor's, where the two readers got another revision. A hash in the key
 * does not tell which link is which. So it is one that differs in the revision alone and that the visitor did not get.
 */
const addressInCopy = (own: Links, visitor: Links, name: string, href: string): string | undefined => {
  const [held, given] = [addressesOf(own, name), addressesOf(visitor, name)]
  const only = (these: string[], others: string[]): string[] => these.filter((one) => !others.includes(one) && ofAnyRevision(one) === ofAnyRevision(href))
  return only(held, given)[only(given, held).indexOf(href)]
}

/**
 * The visitor's links, with the address that the copy has for its own. One of those that the visitor does not get is kept
 * by its address alone, as a module can put beside it what an administrator may do there.
 */
const sharedLinks = (own: Links, visitor: Links, ofTheCopy: string[]): Links => {
  const given = namesOf(visitor)
  const shared: Links = {}
  for (const key of Object.keys({ ...own, ...visitor })) {
    const name = nameOf(key)
    const isOfTheCopy = ofTheCopy.includes(name)
    const href = isOfTheCopy ? own[key]?.href : undefined
    if (Object.hasOwn(visitor, key)) {
      const link = visitor[key]!
      const address = key === name && href ? href : isOfTheCopy && link?.href ? addressInCopy(own, visitor, name, link.href) : undefined
      shared[key] = address ? { ...link, href: address } : link
    } else if (href && !given.includes(name)) shared[name] ??= { href }
  }
  return shared
}

/**
 * Core's links to other revisions, by their addresses alone. They have the path of `self`. A module's link of the same name
 * leads elsewhere, so it is none of them.
 */
const revisionLinks = (own: Links): Links => {
  const paths = addressesOf(own, 'self').map((href) => href.split('?')[0])
  return Object.fromEntries(Object.entries(own).flatMap(([key, link]) => {
    const name = nameOf(key)
    const { href = '' } = link ?? {}
    const [path, query] = href.split('?')
    return TO_REVISIONS.includes(name) && paths.includes(path) && new URLSearchParams(query).get('resourceVersion') === `rel:${name}` ? [[name, { href }]] : []
  }))
}

/** Something with the links that are shared. What had none and gets none is left as it was. */
const relinked = <T extends { links?: unknown }>(copy: T, visitor: { links?: unknown } | undefined, ofTheCopy: string[], lost: Set<string>): T => {
  const own = (copy.links ?? {}) as Links
  const links = sharedLinks(own, (visitor?.links ?? {}) as Links, ofTheCopy)
  for (const name of lostOf(own, links)) lost.add(name)
  return copy.links || Object.keys(links).length ? { ...copy, links } : copy
}

/**
 * Gives a resource that an administrator read the links that a visitor gets of it. Where a visitor cannot read it, it keeps
 * the links that core gives every reader: `self`, the ones to other revisions, and `self` and `related` on a relationship.
 *
 * @param resource - The administrator's copy. It is left as it was.
 * @param visitor - The visitor's copy, or nothing where a visitor cannot read it.
 * @returns The resource, and the names of the links it lost.
 */
export const withVisitorLinks = (resource: Resource, visitor: Resource | undefined): { resource: Resource, lost: string[] } => {
  const lost = new Set<string>()
  const copy = relinked(resource, visitor ?? { links: revisionLinks((resource.links ?? {}) as Links) }, OF_RESOURCE, lost)
  if (!copy.relationships) return { resource: copy, lost: [...lost] }
  // A relationship that a visitor does not see is one that a visitor cannot read.
  const relationships = Object.fromEntries(Object.entries(copy.relationships).map(([name, relationship]) => [name, relinked(relationship, visitor?.relationships?.[name], OF_RELATIONSHIP, lost)]))
  return { resource: { ...copy, relationships }, lost: [...lost] }
}
