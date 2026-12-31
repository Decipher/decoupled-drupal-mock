/**
 * The routes recorded as whole answers: Decoupled Router's lookups, the menus, the views, and any path the options name.
 * `record` is how every part of a recording keeps a route.
 */

import type { Document, Recorded, Resource } from 'decoupled-drupal-mock'
import { sortedSearch } from 'decoupled-drupal-mock'
import { SKIPPED } from '../site/client.ts'
import { apart, CACHED } from './cache.ts'
import type { LanguageReading, RecordContext } from './context.ts'
import { scrub } from './exclude.ts'
import { holdsPast, withoutPastAliases } from './past-limits.ts'
import { counted } from './progress.ts'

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

/** An attribute of a resource. One that JSON:API omits for every user has no attributes. */
const attributeOf = (resource: Resource, name: string): unknown => (resource.attributes as Record<string, unknown> | undefined)?.[name]

/** The internal id of each resource, by the attribute that holds it. One without it is left out and logged. */
const idsOf = (log: RecordContext['log'], resources: Resource[], name: string, lost: string): Array<{ id: string, resource: Resource }> => resources.flatMap((resource) => {
  const id = attributeOf(resource, name)
  if (id !== undefined) return [{ id: String(id), resource }]
  log(`  ${resource.type}: ${resource.id} has no ${name}, so ${lost}`)
  return []
})

/** The system path of every resource of the types that start with a name, by the attribute that holds its id. */
const systemPathsOf = (log: RecordContext['log'], resources: Record<string, Resource[]>, types: string, path: string, name: string): string[] =>
  Object.entries(resources).filter(([type]) => type.startsWith(types)).flatMap(([, list]) => idsOf(log, list, name, 'the router is not asked for its system path').map(({ id }) => `${path}/${id}`))

/** The pages views give: every enabled page display with a path a client can ask for, such as /recipes. */
const viewPagesOf = (views: Resource[]): string[] => views.flatMap((view) => {
  const attributes = view.attributes as { status?: boolean, display?: Record<string, { display_plugin?: string, display_options?: { path?: string } }> } | undefined
  if (!attributes?.status) return []
  return Object.values(attributes.display || {}).map((display) => display.display_plugin === 'page' ? display.display_options?.path : undefined).filter((path): path is string => !!path && !path.includes('%') && !path.startsWith('admin/')).map((path) => `/${path}`)
})

/** The paths of the resources themselves: every alias, then every system path. */
const resourcePaths = (resources: Record<string, Resource[]>, log: RecordContext['log']): string[] => {
  const aliases = Object.values(resources).flat().map((resource) => (resource.attributes as { path?: { alias?: string | null } } | undefined)?.path?.alias).filter((alias): alias is string => !!alias)
  const nodes = systemPathsOf(log, resources, 'node--', '/node', 'drupal_internal__nid')
  const terms = systemPathsOf(log, resources, 'taxonomy_term--', '/taxonomy/term', 'drupal_internal__tid')
  // A Canvas page's own path, which Canvas answers with a redirect to its alias.
  const canvasPages = systemPathsOf(log, resources, 'canvas_page--canvas_page', '/page', 'drupal_internal__id')
  // The path every alias stands for, as a module can hide the id it is made from: Commerce API does a product's.
  const aliased = (resources['path_alias--path_alias'] || []).map((alias) => (alias.attributes as { path?: string } | undefined)?.path).filter((path): path is string => !!path)
  return [...aliases, ...nodes, ...terms, ...canvasPages, ...aliased]
}

/** The paths Decoupled Router is asked for in a language. */
interface AskedPaths { prefixed: string[], paths: string[] }

/** Some paths under a language's prefix, and without it too where the language is the default one. */
const underPrefix = (own: string[], front: { prefixed: string[], unprefixed: string[] }, lang: string, isDefault: boolean): AskedPaths => {
  const prefixed = [...front.prefixed, ...own.map((path) => `${lang}${path}`)]
  // The default language answers unprefixed too, as a client asks for `/` or `/node/1`.
  return { prefixed, paths: [...new Set([...prefixed, ...(isDefault && lang ? [...front.unprefixed, ...own] : [])])] }
}

const lookupOf = (path: string): string => `/router/translate-path?path=${encodeURIComponent(path)}`

/** The lookups under a language's own prefix. The router answers there in that language, asked for a path with its prefix or without. */
const ownLookups = ({ prefixed }: AskedPaths, lang: string): string[] => lang ? [...new Set([...prefixed, ...prefixed.map((path) => path === lang ? '/' : path.slice(lang.length))])].map((path) => `${lang}${lookupOf(path)}`) : []

/**
 * Every lookup that a language's router is asked for on account of some resources.
 *
 * @param resources - The resources, by type.
 * @param reading - The language.
 * @param defaultLanguage - The default language of the site.
 */
export const resourceLookups = (resources: Record<string, Resource[]>, { lang, langcode }: Pick<LanguageReading, 'lang' | 'langcode'>, defaultLanguage: string): string[] => {
  const asked = underPrefix(resourcePaths(resources, () => undefined), { prefixed: [], unprefixed: [] }, lang, langcode === defaultLanguage)
  return [...asked.paths.map(lookupOf), ...ownLookups(asked, lang)]
}

/**
 * The paths Decoupled Router is asked for in a language: every resource's alias, every node's and term's system path,
 * the pages views give, and the front page.
 *
 * @param resources - The language's resources, by type.
 * @param lang - Its prefix with its slash, or nothing.
 * @param isDefault - Whether it is the default language.
 * @param log - Takes a line for each resource with no id to ask by.
 * @returns The paths under the language's prefix, and all of them with the unprefixed ones the default language answers.
 */
export const routerPaths = (resources: Record<string, Resource[]>, lang: string, isDefault: boolean, log: RecordContext['log'] = () => undefined): AskedPaths =>
  underPrefix([...resourcePaths(resources, log), ...viewPagesOf(resources['view--view'] || [])], { prefixed: [lang || '/', `${lang}/node`], unprefixed: ['/', '/node'] }, lang, isDefault)

/**
 * Records Decoupled Router's answer for every path of a language.
 *
 * @param context - The recording.
 * @param reading - The language, once its collections are read.
 * @param hidesPath - Whether the alias of a type's resources is left out, as an account's is where its name is replaced.
 * @returns The paths, which Canvas is asked for too.
 */
export const recordRouter = async (context: RecordContext, reading: LanguageReading, hidesPath: (type: string) => boolean = () => false): Promise<string[]> => {
  const { log } = context
  const { langcode, lang } = reading
  const asked = routerPaths(Object.fromEntries(Object.entries(withoutPastAliases(reading)).filter(([type]) => !hidesPath(type))), lang, langcode === context.options.defaultLanguage, log)
  log(`${langcode}: ${asked.paths.length} router lookups`)
  for (const path of counted(context.progress, `${langcode} router lookups`, asked.paths)) await record(context, lookupOf(path))
  if (lang) {
    const own = ownLookups(asked, lang)
    log(`${langcode}: ${own.length} router lookups under ${lang}`)
    for (const path of counted(context.progress, `${langcode} router lookups in the language`, own)) await record(context, path)
  }
  return asked.paths
}

/** Records each menu, as JSON:API Menu Items and as linksets. */
export const recordMenus = async (context: RecordContext, { langcode, lang, resources }: LanguageReading): Promise<void> => {
  for (const { id } of counted(context.progress, `${langcode} menus`, idsOf(context.log, resources['menu--menu'] || [], 'drupal_internal__id', 'its links are not recorded'))) {
    await record(context, `${lang}/jsonapi/menu_items/${id}`)
    await record(context, `${lang}/system/menu/${id}/linkset`)
  }
}

/** The most pages of a view that are recorded after its first one. */
export const MOST_VIEW_PAGES = 10

/** The page an answer links as the next one, as a path on the site. */
const nextOf = ({ body }: Recorded, pathOf: RecordContext['pathOf']): string | undefined => {
  const { links } = Object(body) as Document
  return links?.next ? pathOf(links.next.href) : undefined
}

/**
 * Records the pages of a view after its first one, as far as each links another. A page with a resource past a limit is
 * left out once all is read, and the ones after it are of no use without it.
 */
const recordViewPages = async (context: RecordContext, path: string, first: Recorded): Promise<void> => {
  const { log, pathOf, recorded } = context
  const read = new Set([keyOf(path)])
  const after = (entry: Recorded): string | undefined => holdsPast(context, entry) ? undefined : nextOf(entry, pathOf)
  let next = after(first)
  while (next && next.split('?')[0] === path && !read.has(keyOf(next))) {
    if (read.size > MOST_VIEW_PAGES) {
      log(`  ${path}: has more than ${MOST_VIEW_PAGES} pages after the first, and the rest are not recorded. Name the ones a client asks for in \`routes\``)
      return
    }
    const entry = await record(context, next)
    if (entry.status !== 200) {
      delete recorded[keyOf(next)]
      log(`  ${path}: a page after the first answered ${entry.status}, so it is not recorded, and neither is any after it`)
      return
    }
    read.add(keyOf(next))
    next = after(entry)
  }
}

/** Records every display of every view, through JSON:API Views. `record` reads on where one has more pages. */
export const recordViews = async (context: RecordContext, { langcode, lang, resources }: LanguageReading): Promise<void> => {
  const views = idsOf(context.log, resources['view--view'] || [], 'drupal_internal__id', 'its displays are not recorded')
  const paths = views.flatMap(({ id, resource }) => Object.keys(attributeOf(resource, 'display') || {}).map((display) => `${lang}/jsonapi/views/${id}/${display}`))
  for (const path of counted(context.progress, `${langcode} views`, paths)) {
    const entry = await record(context, path)
    if (entry.status !== 200) delete context.recorded[`GET ${path}`]
    else if (context.readOnly) await recordViewPages(context, path, entry)
  }
}
