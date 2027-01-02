/**
 * Where a client may send a request: which URLs are on the site, and which of those a config leaves out. It also reads
 * where a redirect leads. It sends nothing.
 */

export interface Bounds {
  /** Whether a URL has the site's own scheme, host and port. */
  onSite: (url: string) => boolean
  /** Whether a URL on the site is one to leave out. */
  skips: (url: string) => boolean
  /** Leaves out more: every path on the site, with its query, that a test says yes to. */
  leaveOut: (test: (path: string) => boolean) => void
  /** Adds URL prefixes of languages, for a site whose languages are learned from it. */
  addPrefixes: (prefixes: string[]) => void
}

const REDIRECTS = new Set([301, 302, 303, 307, 308])

/**
 * The URL a redirect leads to.
 *
 * @param answer - The answer.
 * @param url - The URL that was asked for, which the redirect may be relative to.
 * @returns The full URL, or nothing when the answer is no redirect or does not say where to.
 */
export const redirectOf = ({ status, headers }: Response, url: string): string | undefined => {
  const location = headers.get('location')
  if (!location || !REDIRECTS.has(status) || !URL.canParse(location, url)) return undefined
  const target = new URL(location, url)
  target.hash = ''
  return target.href
}

const decoded = (path: string): string => {
  try {
    return decodeURIComponent(path)
  } catch {
    return path
  }
}

/** A path as Drupal routes it: without regard to case, encoding, repeated slashes or the front controller's name. */
export const plain = (path: string): string => decoded(path).toLowerCase().replace(/\/{2,}/g, '/').replace(/^\/index\.php(?=\/)/, '').replace(/\/$/, '')

/** What is left of a path below a directory, as it was given. The whole path when it is not below it. */
const below = (path: string, root: string): string => {
  const end = [...path.matchAll(/\/|$/g)].map(({ index }) => index).find((at) => plain(path.slice(0, at)) === root)
  return end === undefined ? path : path.slice(end)
}

const within = (path: string, top: string): boolean => path === top || path.startsWith(`${top}/`)

/**
 * The bounds of one site.
 *
 * @param base - The site's URL, with no trailing slash.
 * @param skipPaths - Paths to leave out, each with everything below it.
 * @param prefixes - The URL prefixes of the site's languages. A path is left out below each of them too.
 */
export const createBounds = (base: string, skipPaths: string[] = [], prefixes: string[] = []): Bounds => {
  const site = new URL(base)
  const root = plain(site.pathname)
  const tops = skipPaths.map(plain)
  const languages: string[] = []
  const addPrefixes = (more: string[]): void => { languages.push(...more.filter(Boolean).map((prefix) => plain(`/${prefix}`))) }
  addPrefixes(prefixes)
  const tests: Array<(path: string) => boolean> = []
  const onSite = (url: string): boolean => new URL(url).origin === site.origin
  return {
    onSite,
    skips: (url) => {
      if (!onSite(url)) return false
      const { pathname, search } = new URL(url)
      const own = below(pathname, root)
      const path = plain(own)
      const paths = [path, ...languages.filter((prefix) => within(path, prefix)).map((prefix) => path.slice(prefix.length))]
      return tops.some((top) => paths.some((candidate) => within(candidate, top))) || tests.some((test) => test(`${own}${search}`))
    },
    leaveOut: (test) => { tests.push(test) },
    addPrefixes,
  }
}
