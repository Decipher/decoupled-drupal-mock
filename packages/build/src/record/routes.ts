/**
 * The routes recorded as whole answers: Decoupled Router's lookups, the menus, the views, and any path the options name.
 * `record` is how every part of a recording keeps a route.
 */

import type { Recorded, Resource } from 'decoupled-drupal-mock'
import { sortedSearch } from 'decoupled-drupal-mock'
import { SKIPPED } from '../site/client.ts'
import { apart, CACHED } from './cache.ts'
import type { LanguageReading, RecordContext } from './context.ts'
import { scrub } from './exclude.ts'

/** The key a path's GET is recorded under. */
export const keyOf = (path: string): string => {
  const [pathname, search = ''] = path.split('?') as [string, string?]
  return `GET ${pathname}${search ? `?${sortedSearch(search)}` : ''}`
}

/**
 * Records a GET under its key. Nothing is recorded of one the config skips, or that answers with a resource it skips.
 *
 * @param context - The recording.
 * @param path - The path, with its query string.
 * @param headers - Credentials, for a request a visitor does not make.
 * @param marker - A `#` marker on the key, for one asked with credentials a visitor's request does not carry.
 */
export const record = async (context: RecordContext, path: string, headers: Record<string, string> = {}, marker = ''): Promise<Recorded> => {
  const entry = apart(scrub(await context.client.get(path, headers, CACHED), context.exclusion), context.cache)
  const kept = entry.status === SKIPPED ? undefined : context.skips.strip(entry)
  if (kept) context.recorded[`${keyOf(path)}${marker}`] = kept
  if (!marker && !path.startsWith('/canvas/')) context.asked.add(path)
  return kept ?? entry
}

/** The system path of every resource of the types that start with a name, by the attribute that holds its id. */
const systemPathsOf = (resources: Record<string, Resource[]>, types: string, path: string, id: string): string[] =>
  Object.entries(resources).filter(([type]) => type.startsWith(types)).flatMap(([, list]) => list.map((resource) => `${path}/${String((resource.attributes as Record<string, unknown> | undefined)?.[id])}`))

/** The pages views give: every enabled page display with a path a client can ask for, such as /recipes. */
const viewPagesOf = (views: Resource[]): string[] => views.flatMap((view) => {
  const attributes = view.attributes as { status?: boolean, display?: Record<string, { display_plugin?: string, display_options?: { path?: string } }> }
  if (!attributes.status) return []
  return Object.values(attributes.display || {}).map((display) => display.display_plugin === 'page' ? display.display_options?.path : undefined).filter((path): path is string => !!path && !path.includes('%') && !path.startsWith('admin/')).map((path) => `/${path}`)
})

/**
 * The paths Decoupled Router is asked for in a language: every resource's alias, every node's and term's system path,
 * the pages views give, and the front page.
 *
 * @param resources - The language's resources, by type.
 * @param lang - Its prefix with its slash, or nothing.
 * @param isDefault - Whether it is the default language.
 * @returns The paths under the language's prefix, and all of them with the unprefixed ones the default language answers.
 */
export const routerPaths = (resources: Record<string, Resource[]>, lang: string, isDefault: boolean): { prefixed: string[], paths: string[] } => {
  const aliases = Object.values(resources).flat().map((resource) => (resource.attributes as { path?: { alias?: string | null } } | undefined)?.path?.alias).filter((alias): alias is string => !!alias)
  const nodes = systemPathsOf(resources, 'node--', '/node', 'drupal_internal__nid')
  const terms = systemPathsOf(resources, 'taxonomy_term--', '/taxonomy/term', 'drupal_internal__tid')
  // A Canvas page's own path, which Canvas answers with a redirect to its alias.
  const canvasPages = (resources['canvas_page--canvas_page'] || []).map((page) => `/page/${String((page.attributes as { drupal_internal__id?: number } | undefined)?.drupal_internal__id)}`)
  // The path every alias stands for, as a module can hide the id it is made from: Commerce API does a product's.
  const aliased = (resources['path_alias--path_alias'] || []).map((alias) => (alias.attributes as { path?: string } | undefined)?.path).filter((path): path is string => !!path)
  const systemPaths = [...nodes, ...terms, ...canvasPages, ...aliased]
  const viewPages = viewPagesOf(resources['view--view'] || [])
  const prefixed = [lang || '/', `${lang}/node`, ...aliases.map((alias) => `${lang}${alias}`), ...systemPaths.map((path) => `${lang}${path}`), ...viewPages.map((path) => `${lang}${path}`)]
  // The default language answers unprefixed too, as a client asks for `/` or `/node/1`.
  const unprefixed = isDefault && lang ? ['/', '/node', ...aliases, ...systemPaths, ...viewPages] : []
  return { prefixed, paths: [...new Set([...prefixed, ...unprefixed])] }
}

/**
 * Records Decoupled Router's answer for every path of a language.
 *
 * @param context - The recording.
 * @param reading - The language, once its collections are read.
 * @returns The paths, which Canvas is asked for too.
 */
export const recordRouter = async (context: RecordContext, { langcode, lang, resources }: LanguageReading): Promise<string[]> => {
  const { log } = context
  const { prefixed, paths } = routerPaths(resources, lang, langcode === context.options.defaultLanguage)
  log(`${langcode}: ${paths.length} router lookups`)
  for (const path of paths) await record(context, `/router/translate-path?path=${encodeURIComponent(path)}`)
  // Under a language's prefix the router answers in that language, asked for the path with its prefix or without.
  if (lang) {
    const own = [...new Set([...prefixed, ...prefixed.map((path) => path === lang ? '/' : path.slice(lang.length))])]
    log(`${langcode}: ${own.length} router lookups under ${lang}`)
    for (const path of own) await record(context, `${lang}/router/translate-path?path=${encodeURIComponent(path)}`)
  }
  return paths
}

/** Records each menu, as JSON:API Menu Items and as linksets. */
export const recordMenus = async (context: RecordContext, { lang, resources }: LanguageReading): Promise<void> => {
  for (const menu of resources['menu--menu'] || []) {
    const id = String((menu.attributes as { drupal_internal__id?: string }).drupal_internal__id)
    await record(context, `${lang}/jsonapi/menu_items/${id}`)
    await record(context, `${lang}/system/menu/${id}/linkset`)
  }
}

/** Records every display of every view, through JSON:API Views. */
export const recordViews = async (context: RecordContext, { lang, resources }: LanguageReading): Promise<void> => {
  for (const view of resources['view--view'] || []) {
    const attributes = view.attributes as { drupal_internal__id?: string, display?: Record<string, unknown> }
    for (const display of Object.keys(attributes.display || {})) {
      const path = `${lang}/jsonapi/views/${attributes.drupal_internal__id}/${display}`
      const entry = await record(context, path)
      if (entry.status !== 200) delete context.recorded[`GET ${path}`]
    }
  }
}
