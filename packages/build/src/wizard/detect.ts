// What a site tells of itself: its types, modules, languages and version, each with how it was learned.
// It reads as a visitor, with GET alone, and asks nobody anything.
import { ConfigError } from '../exit.ts'
import type { RecordContext } from '../record/context.ts'
import { indexPath, linksOf, readIndexes } from '../record/indexes.ts'
import type { IndexLinks } from '../record/indexes.ts'
import { learnLanguages } from '../record/languages.ts'
import type { Learned } from '../record/languages.ts'
import { matches } from '../sanitize/names.ts'
import type { SiteAnswer, SiteClient } from '../site/client.ts'

/** A module that was found, by the name of its project, and how. */
export interface FoundModule { project: string, name: string, how: string }

/** What was learned of a site. */
export interface Detected {
  /** The types of the index, each with the path of its collection. It is empty for a type the index gives no link. */
  links: Record<string, string>
  /** One project can be here twice, as Canvas is with its pages and its content API. */
  modules: FoundModule[]
  /** None where no answer names a language. */
  languages: Learned | undefined
  core: { major: string, how: string } | undefined
}

/** The modules that a type tells of. */
const BY_TYPE: ReadonlyArray<[pattern: string, project: string, name: string]> = [
  ['consumer--consumer', 'consumers', 'Consumers'],
  ['oauth2_token--*', 'simple_oauth', 'Simple OAuth'],
  ['canvas_page--canvas_page', 'canvas', 'Canvas'],
  ['commerce_*', 'commerce', 'Commerce'],
  ['webform_submission--*', 'webform', 'Webform'],
  ['paragraph--*', 'paragraphs', 'Paragraphs'],
]

const isJson = ({ headers }: SiteAnswer): boolean => !!headers['content-type']?.includes('json')

/** Whether a route is there: it answers with JSON, and a 404 says that it found nothing and not that there is no route. */
const answers = (found: RegExp) => (answer: SiteAnswer): boolean => isJson(answer) && (answer.status !== 404 || found.test(JSON.stringify(answer.body)))

/** The modules that a route tells of, asked for as `record` does. */
const BY_ROUTE: ReadonlyArray<{ path: string, project: string, name: string, isThere: (answer: SiteAnswer) => boolean, bare?: true }> = [
  { path: '/router/translate-path?path=/', project: 'decoupled_router', name: 'Decoupled Router', isThere: answers(/"Unable to resolve path/) },
  { path: '/jsonapi/menu_items/main', project: 'jsonapi_menu_items', name: 'JSON:API Menu Items', isThere: answers(/parameter was not converted/) },
  { path: '/jsonapi/decoupled/settings', project: 'decoupled_settings', name: 'Decoupled Settings', isThere: answers(/$^/) },
  { path: '/canvas/content-api?requestUri=/', project: 'canvas', name: 'Canvas Headless', isThere: answers(/"about:blank"/), bare: true },
]

const modulesByType = (types: string[]): FoundModule[] => BY_TYPE.flatMap(([pattern, project, name]) => {
  const type = types.find((one) => matches(pattern, one))
  return type ? [{ project, name, how: `the index lists ${type}` }] : []
})

const modulesByRoute = async (client: SiteClient, lang: string): Promise<FoundModule[]> => {
  const found: FoundModule[] = []
  for (const { path, project, name, isThere, bare } of BY_ROUTE) {
    const asked = `${bare ? '' : lang}${path}`
    const answer = await client.get(asked)
    if (isThere(answer)) found.push({ project, name, how: `${asked.split('?')[0]} answered ${answer.status}` })
  }
  return found
}

/** The major version, from the header that Drupal sends, or from the tag it writes in a page. */
const readCore = async (client: SiteClient, index: string): Promise<Detected['core']> => {
  const { headers } = await client.get(index, {}, ['x-generator'])
  const sent = /^Drupal (\d+)/.exec(headers['x-generator'] ?? '')?.[1]
  if (sent) return { major: sent, how: 'the X-Generator header' }
  const { body } = await client.get('/')
  const written = /<meta name="generator" content="Drupal (\d+)/i.exec(typeof body === 'string' ? body : '')?.[1]
  return written ? { major: written, how: 'the Generator tag of the front page' } : undefined
}

/** The languages, or nothing where no answer names one. */
const readLanguages = async (asked: Pick<RecordContext, 'client' | 'pathOf'>): Promise<Learned | undefined> => {
  try {
    return await learnLanguages(asked)
  } catch (err) {
    if (err instanceof ConfigError) return undefined
    throw err
  }
}

/**
 * Reads the index of each language under its prefix, and checks that it links there.
 *
 * @param asked - What the site is asked with.
 * @param languages - Langcode to URL prefix.
 * @returns The links of every index.
 * @throws {SiteError} When an answer is no JSON:API index, or links another language.
 */
export const readLinks = async ({ client, pathOf }: Pick<RecordContext, 'client' | 'pathOf'>, languages: Record<string, string>): Promise<IndexLinks> => {
  const indexes = await readIndexes(client, languages)
  return Object.assign({}, ...Object.entries(languages).map(([langcode, prefix]) => linksOf(indexes[langcode]!, langcode, prefix ? `/${prefix}` : '', pathOf))) as IndexLinks
}

/**
 * Learns what a site tells a visitor of itself. The languages come first: Drupal can cache the index without a prefix,
 * and then give it for one with a prefix.
 *
 * @param client - A client that reads as a visitor. One that asks for each URL once saves the site some requests.
 * @param pathOf - Gives a link as a path on the site.
 * @throws {SiteError} When the site does not answer with a JSON:API index.
 */
export const detectSite = async (client: SiteClient, pathOf: RecordContext['pathOf']): Promise<Detected> => {
  const languages = await readLanguages({ client, pathOf })
  const main = languages ? languages.languages[languages.defaultLanguage]! : ''
  const { self: _self, ...links } = await readLinks({ client, pathOf }, languages?.languages ?? { en: '' })
  return {
    links: Object.fromEntries(Object.entries(links).map(([type, link]) => [type, link ? pathOf(link.href) : ''])),
    modules: [...modulesByType(Object.keys(links)), ...await modulesByRoute(client, main ? `/${main}` : '')],
    languages,
    core: await readCore(client, indexPath(main)),
  }
}
