import type { Document } from './types.js'

/** Where each resource type is served, under JSON:API's base path. */
export interface Routes {
  /** A type's path under the base path, with no slash at either end: `node/page`, or `products/physical`. */
  pathOf: (type: string) => string
  /** The type the first segments of a path under the base path name, and how many of them name it. */
  match: (segments: string[]) => { type: string, length: number } | undefined
}

/** The path of a type the index gives none: its name, with a slash for the separator. */
const namedPath = (type: string): string => type.replace('--', '/')

/** A link's path with no slash at its end, or nothing for a link that is no address. */
const pathname = (href: string): string | undefined => {
  try {
    return new URL(href, 'https://drupal.invalid').pathname.replace(/\/+$/, '')
  } catch {
    return undefined
  }
}

/**
 * Reads each type's path from the index Drupal served.
 *
 * JSON:API builds a type's routes on the path the type gives, and names them by the type. The path is the type's name
 * with a slash for its separator unless a module gives another, as Commerce API does: `product--physical` is at
 * `products/physical`, and `currency`, a type with no bundle in its name, is at `currencies`. The index links every
 * type by name to its collection, so it holds each one's path.
 *
 * @param index - The index of the default language, as the dump holds it.
 */
export const createRoutes = (index: Pick<Document, 'links'> | undefined): Routes => {
  const paths = new Map<string, string>()
  const types = new Map<string, string>()
  const links = index?.links || {}
  const base = links.self?.href ? pathname(links.self.href) : undefined
  for (const [type, link] of Object.entries(links)) {
    const full = type !== 'self' && link?.href ? pathname(link.href) : undefined
    if (base === undefined || !full?.startsWith(`${base}/`)) continue
    const path = full.slice(base.length + 1)
    paths.set(type, path)
    types.set(path, type)
  }
  // The longest path any type has, in segments: no more of a request's are tried.
  const depth = Math.max(2, ...[...types.keys()].map((path) => path.split('/').length))

  return {
    pathOf: (type) => paths.get(type) ?? namedPath(type),
    match: (segments) => {
      for (let length = Math.min(depth, segments.length); length > 0; length--) {
        const type = types.get(segments.slice(0, length).join('/'))
        if (type) return { type, length }
      }
      // A type the index does not list is at its name's path. One the index lists elsewhere has no route there.
      const [entityType, bundle] = segments
      if (!entityType || !bundle) return undefined
      const type = `${entityType}--${bundle}`
      return paths.has(type) ? undefined : { type, length: 2 }
    },
  }
}
