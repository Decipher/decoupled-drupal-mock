/**
 * The resource types a recording leaves out whole: which paths would give a resource of one, and what an answer is
 * without them. An identifier of one in a relationship stays here as Drupal gave it. It sends no request and writes nothing.
 */

import type { Recorded, Resource } from 'decoupled-drupal-mock'
import { matches } from '../sanitize/names.ts'
import { withoutOmissions } from '../sanitize/omissions.ts'
import { plain } from '../site/bounds.ts'
import type { RecordContext, RecordOptions } from './context.ts'

/** The types that no site can list, each with the reason. A site that has one names it in its index all the same. */
const CANNOT_LIST: Readonly<Record<string, string>> = Object.fromEntries(['staged_config_update', 'staged_language_config_override'].map((name) => [`${name}--${name}`, 'Drupal Canvas refuses every query of it']))

/** The types to skip: the ones of the config, and the ones that no site can list. */
export const skippedTypes = (skipTypes: string[] = []): string[] => [...new Set([...skipTypes, ...Object.keys(CANNOT_LIST)])]

/** Why no site can list a type, or nothing where one can. */
export const cannotList = (type: string): string | undefined => CANNOT_LIST[type]

/** Why a type in `skippedTypes` is skipped. */
export const whySkipped = (type: string): string => cannotList(type) ?? '`skipTypes` of the config'

export interface TypeSkips {
  /** Whether a path on the site would give a resource of a type that is left out. */
  leads: (path: string) => boolean
  /** An answer without the resources of such a type, or nothing when it was about one alone. */
  strip: <T extends Recorded>(entry: T) => T | undefined
  /** Leaves out more types from here on. */
  leaveOut: (types: string[]) => void
}

type Identifier = { type: string, id: string }

/** The skips of a recording that leaves no type out whole. */
export const NO_SKIPS: TypeSkips = { leads: () => false, strip: (entry) => entry, leaveOut: () => undefined }

/** Whether an item is a resource, and not an identifier, which has a type and an id alone. */
const isResource = (item: Resource): boolean => ['attributes', 'relationships', 'links'].some((key) => key in item)

/** An entity as Canvas Headless names one, in what an answer is about and in the props of a component that shows it. */
interface CanvasEntity { entityType?: string, bundle?: string }

const canvasTypeOf = (entity: CanvasEntity | undefined): string => `${entity?.entityType}--${entity?.bundle}`

/** Canvas content without the components that match, at any depth of its slots. */
const withoutComponents = (content: unknown, matches: (component: unknown) => boolean): unknown => {
  if (!content || typeof content !== 'object') return content
  if (Array.isArray(content)) return content.filter((item) => !matches(item)).map((item) => withoutComponents(item, matches))
  return Object.fromEntries(Object.entries(content).filter(([, value]) => !matches(value)).map(([key, value]) => [key, withoutComponents(value, matches)]))
}

/** What a relationship leads to. Its name is given without regard to case, as Drupal finds its route so. */
const targetsOf = ({ relationships = {} }: Resource, field: string): Identifier[] => {
  const name = Object.keys(relationships).find((key) => key.toLowerCase() === field)
  const data = name && relationships[name]?.data
  return data ? [data].flat() : []
}

/**
 * The skips for a list of types.
 *
 * @param types - The types, or patterns for them.
 * @param options - The languages of the recording.
 * @param languages - What was read of each, which is filled in as the recording goes. A path below a resource leads
 *   where that resource's relationship does.
 * @param pathOf - Gives a link as a path on the site.
 */
export const typeSkips = (types: string[], { languages: prefixes, defaultLanguage }: Pick<RecordOptions, 'languages' | 'defaultLanguage'>, languages: RecordContext['languages'], pathOf: RecordContext['pathOf']): TypeSkips => {
  const left = new Set(types)
  const patterns = types.filter((type) => type.includes('*'))
  const isLeftOut = (type: string): boolean => left.has(type) || patterns.some((pattern) => matches(pattern, type))
  const isLeft = ({ type }: Identifier): boolean => isLeftOut(type)
  /** Every type that is left out by its name, and the ones of a language's index that a pattern fits. */
  const namesIn = (langcode: string): Set<string> => new Set([...left, ...Object.keys(languages[langcode]?.links ?? {})].filter((type) => !type.includes('*') && isLeftOut(type)))

  /** The paths a type's collection has in a language, as `plain` gives them: the one its index links, and the one JSON:API gives by default. */
  const collectionsOf = (langcode: string, type: string): string[] => {
    const lang = plain(`/${prefixes[langcode] ?? ''}`)
    const link = languages[langcode]?.links[type]
    const paths = [plain(`${lang}/jsonapi/${type.replace('--', '/')}`), ...(link ? [plain(pathOf(link.href).split('?')[0]!)] : [])]
    // The default language answers without its prefix too.
    return langcode === defaultLanguage && lang ? [...paths, ...paths.map((path) => path.slice(lang.length))] : paths
  }

  /** Whether a path is a resource's related route, and that relationship leads to a type that is left out. */
  const relates = (pathname: string): boolean => Object.values(languages).some(({ langcode, resources }) => Object.entries(resources).some(([type, list]) => collectionsOf(langcode, type).some((collection) => {
    const [id, field, ...rest] = pathname.startsWith(`${collection}/`) ? pathname.slice(collection.length + 1).split('/') : []
    if (!id || !field || rest.length) return false
    // One the recording does not have is judged by the others of its type.
    const own = list.find((resource) => resource.id.toLowerCase() === id)
    return (own ? [own] : list).some((resource) => targetsOf(resource, field).some(isLeft))
  })))

  const leads = (path: string): boolean => {
    const pathname = plain(path.split('?')[0]!)
    return Object.keys(prefixes).some((langcode) => [...namesIn(langcode)].some((type) => collectionsOf(langcode, type).some((collection) => pathname === collection || pathname.startsWith(`${collection}/`)))) || relates(pathname)
  }

  const isLeftInCanvas = (component: unknown): boolean => isLeftOut(canvasTypeOf((component as { props?: CanvasEntity } | null)?.props))

  const strip: TypeSkips['strip'] = (entry) => {
    // Drupal names what it omits by its path, which is all there is to know the type by.
    const body = withoutOmissions(entry.body, (href) => leads(pathOf(href))) as { content?: unknown, entity?: CanvasEntity, route?: { entity?: CanvasEntity }, data?: Resource[] | Resource | null, included?: Resource[], meta?: { count?: number }, jsonapi?: { resourceName?: string } } | null
    if (!body || typeof body !== 'object') return entry
    if (Array.isArray(body)) return { ...entry, body }
    // Decoupled Router names the type of the entity a path leads to, and gives its label.
    if (isLeftOut(String(body.jsonapi?.resourceName))) return undefined
    // Canvas Headless names it by its parts, for a path and at its entity endpoint.
    if ([body.entity, body.route?.entity].some((entity) => isLeftOut(canvasTypeOf(entity)))) return undefined
    const keeps = (item: Resource): boolean => !(isLeft(item) && isResource(item))
    const { data, included, meta } = body
    if (data && !Array.isArray(data) && data.type && !keeps(data)) return undefined
    const kept = Array.isArray(data) ? data.filter((item) => !item?.type || keeps(item)) : data
    const gone = Array.isArray(data) ? data.length - (kept as Resource[]).length : 0
    return {
      ...entry,
      body: {
        ...body,
        ...('content' in body ? { content: withoutComponents(body.content, isLeftInCanvas) } : {}),
        ...(gone ? { data: kept } : {}),
        ...(gone && typeof meta?.count === 'number' ? { meta: { ...meta, count: meta.count - gone } } : {}),
        ...(Array.isArray(included) ? { included: included.filter(keeps) } : {}),
      },
    }
  }
  return { leads, strip, leaveOut: (more) => { for (const type of more) left.add(type) } }
}
