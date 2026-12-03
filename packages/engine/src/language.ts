import { hasOwn } from './own.js'

/** The path's first segment, decoded as Drupal decodes it, so `/%65s` is Spanish. PHP's urldecode() leaves what it cannot read as it is. */
const firstSegment = (path: string): string => {
  const segment = path.slice(1).split('/')[0]!
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

/**
 * The language Drupal detects the interface in, by the methods the site enables for it in order. Drupal translates
 * configuration into it and names it in `content-language`. The account's own language counts for a signed-in
 * account with one the site has. The URL counts when its first segment is a language's prefix. The selected language
 * counts when the site names one it has. The engine passes over the other methods, such as the browser's language,
 * and falls back to the default language as Drupal does.
 *
 * @param languages - The languages, as `langcode` to URL prefix (`''` for one without a prefix).
 * @param defaultLanguage - The default language.
 * @param methods - The site's interface detection methods in order, or none to follow the URL alone.
 * @param path - The request path.
 * @param preferred - The signed-in account's preferred langcode, if any.
 * @param selected - The langcode the site sets for `language-selected`, if it sets one.
 * @returns The langcode.
 */
export const interfaceLanguage = (languages: Record<string, string>, defaultLanguage: string, methods: string[] | undefined, path: string, preferred?: string, selected?: string): string => {
  const segment = firstSegment(path)
  for (const method of methods || ['language-url']) {
    if (method === 'language-user' && preferred && hasOwn(languages, preferred)) return preferred
    if (method === 'language-selected' && selected && hasOwn(languages, selected)) return selected
    const prefixed = method === 'language-url' ? Object.entries(languages).find(([, prefix]) => prefix === segment)?.[0] : undefined
    if (prefixed) return prefixed
  }
  return defaultLanguage
}
