// The names of what Drupal omits from an answer. With `jsonapi.debug` on it links to each resource that the reader may
// not see, so the link has the UUID of a draft or of anything else that is hidden. The key of a link is a new one in every
// answer, so it tells nothing. This is given a function that says which links have to go.
import { isFields } from './document.ts'
import type { Fields } from './document.ts'

/** The links to what is omitted, by their keys, where an object is what Drupal has under `meta`. */
const linksOf = (meta: unknown): Array<[string, string]> => {
  const links = isFields(meta) && isFields(meta.omitted) ? meta.omitted.links : undefined
  return isFields(links) ? Object.entries(links).flatMap(([key, link]): Array<[string, string]> => key !== 'help' && isFields(link) && typeof link.href === 'string' ? [[key, link.href]] : []) : []
}

/**
 * Finds the links to what an answer omits, at any depth.
 *
 * @param body - The answer's body, or a part of it.
 */
export const omissionsOf = (body: unknown): string[] => {
  if (typeof body !== 'object' || body === null) return []
  return Object.entries(body).flatMap(([key, value]) => [...(key === 'meta' ? linksOf(value).map(([, href]) => href) : []), ...omissionsOf(value)])
}

/** What Drupal has under `meta`, without the links that go. Without any left it says nothing of omissions, as Drupal does. */
const cleanMeta = (meta: Fields, goes: (href: string) => boolean): Fields => {
  const left = linksOf(meta).filter(([, href]) => goes(href)).map(([key]) => key)
  if (!left.length) return meta
  const { omitted, ...rest } = meta as { omitted: Fields & { links: Fields } }
  if (left.length === linksOf(meta).length) return rest
  return { ...meta, omitted: { ...omitted, links: Object.fromEntries(Object.entries(omitted.links).filter(([key]) => !left.includes(key))) } }
}

/**
 * A copy of a body without some of the links to what it omits, or the body itself when none of them goes.
 *
 * @param body - The answer's body. It is left as it was.
 * @param goes - Whether a link has to go, by where it leads.
 */
export const withoutOmissions = (body: unknown, goes: (href: string) => boolean): unknown => {
  if (!omissionsOf(body).some(goes)) return body
  if (Array.isArray(body)) return body.map((item) => withoutOmissions(item, goes))
  return Object.fromEntries(Object.entries(body as Fields).flatMap(([key, value]) => {
    const cleaned = withoutOmissions(key === 'meta' && isFields(value) ? cleanMeta(value, goes) : value, goes)
    return key === 'meta' && cleaned !== value && !Object.keys(cleaned as Fields).length ? [] : [[key, cleaned]]
  }))
}
