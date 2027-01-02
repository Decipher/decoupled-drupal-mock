/**
 * Learns the languages of a site that the config does not name: each langcode with its URL prefix, and the default one.
 * It asks as a visitor, and as the build where a visitor may not read the list. It records nothing.
 */

import type { Document, Resource } from 'decoupled-drupal-mock'
import { ConfigError } from '../exit.ts'
import type { SiteAnswer, SiteClient } from '../site/client.ts'
import { SiteError } from '../site/errors.ts'
import type { GivenOptions, RecordContext, RecordOptions } from './context.ts'
import { checkIndex, indexPath } from './indexes.ts'

/** Where JSON:API lists the languages. A site without the language module has no such route. */
const LIST = '/jsonapi/configurable_language/configurable_language'
const LANGUAGE = 'content-language'
const GIVE = 'Give each langcode and its URL prefix as `languages`, and one of them as `defaultLanguage`, such as "languages": { "en": "", "es": "es" }, "defaultLanguage": "en".'

/** What the site says of its languages. */
interface Listed {
  /** Whether the site has a list of languages that this reader may not read. */
  hidden: boolean
  /** The language it answers in where no prefix asks for one. */
  main: string
  /** Its languages, but for the ones Drupal locks, which are for content without a language. */
  langcodes: string[]
  /** The prefix the default one is linked under, where the list shows it. */
  prefix: string | undefined
}

/** The part of a recording that this needs. */
type Asked = Pick<RecordContext, 'client' | 'pathOf' | 'log'>

const attributesOf = ({ attributes }: Resource): { drupal_internal__id?: string, locked?: boolean } => attributes ?? {}

/**
 * Reads the list to its last page, as one reader. One who is refused it gets none of it. Any other answer that is no
 * list stops the run, as the site has languages that would be left out without a word.
 */
const readList = async ({ client, pathOf }: Pick<Asked, 'client' | 'pathOf'>, first: SiteAnswer, headers: Record<string, string>): Promise<Resource[]> => {
  if (first.status === 401 || first.status === 403) return []
  const rows: Resource[] = []
  const seen = new Set<string>()
  let answer = first
  for (let path: string | undefined = LIST; path;) {
    seen.add(path)
    const { data, links } = Object(answer.body) as Document
    const fail = (what: string): SiteError => new SiteError(`GET ${path} ${what}, so the languages of the site are not known. Record again, or name them in \`languages\`.`)
    if (answer.status !== 200) throw fail(`answered ${answer.status}`)
    if (!Array.isArray(data)) throw fail('answered 200 with no list')
    rows.push(...data as Resource[])
    const next: string | undefined = links?.next ? pathOf(links.next.href) : undefined
    if (next && seen.has(next)) throw fail('links back to a page that was read')
    if (next) answer = await client.get(next, headers)
    path = next
  }
  return rows
}

/** Asks for the list, and reads the default language from the answer, whatever that is. */
const askList = async ({ client, pathOf }: Pick<Asked, 'client' | 'pathOf'>): Promise<Listed> => {
  const answer = await client.get(LIST, {}, [LANGUAGE])
  checkIndex(LIST, answer)
  const main = answer.headers[LANGUAGE]
  if (!main) throw new ConfigError(`${LIST} does not say which language it is in, so the languages of the site are not known. ${GIVE}`)
  if (answer.status === 404) return { main, langcodes: [main], prefix: undefined, hidden: false }
  let rows = await readList({ client, pathOf }, answer, {})
  if (!rows.length && 'authorization' in client.authorized()) rows = await readList({ client, pathOf }, await client.get(LIST, client.authorized()), client.authorized())
  const langcodes = rows.map(attributesOf).flatMap(({ drupal_internal__id: langcode, locked }) => langcode && !locked ? [langcode] : [])
  const link = (rows[0]?.links as { self?: { href: string } } | undefined)?.self
  return { main, langcodes: langcodes.length ? langcodes : [main], prefix: link && /^(?:\/([^/]+))?\/jsonapi\//.exec(pathOf(link.href))?.[1], hidden: !langcodes.length }
}

/** Whether the index under a langcode answers in that language, as it does where the prefix is the langcode. */
const isPrefix = async (client: SiteClient, langcode: string): Promise<boolean> => {
  const { status, headers } = await client.get(indexPath(langcode), {}, [LANGUAGE])
  return status === 200 && headers[LANGUAGE] === langcode
}

/** The prefix of each language, with the default one first. One whose prefix is not known goes to `unplaced`. */
const prefixesOf = async (client: SiteClient, { main, langcodes, prefix }: Listed, defaultLanguage: string, unplaced: (langcode: string) => void): Promise<Record<string, string>> => {
  const languages: Record<string, string> = {}
  for (const langcode of new Set([defaultLanguage, ...langcodes.toSorted()])) {
    if (langcode === main && prefix) languages[langcode] = prefix
    else if (await isPrefix(client, langcode)) languages[langcode] = langcode
    // What answers without a prefix is the language of the site itself.
    else if (langcode === main) languages[langcode] = ''
    else unplaced(langcode)
  }
  return languages
}

/** What a site tells of its languages, for whoever can be asked for the rest. */
export interface Learned extends Pick<RecordOptions, 'languages' | 'defaultLanguage'> {
  /** The languages that it lists and whose prefix is not their langcode. */
  unplaced: string[]
  /** Whether it has a list that this reader may not read. */
  hidden: boolean
}

/**
 * Learns what a site tells of its languages, and leaves out what it does not.
 *
 * @param asked - What the site is asked with.
 * @throws {ConfigError} When no answer names a language.
 */
export const learnLanguages = async (asked: Pick<Asked, 'client' | 'pathOf'>): Promise<Learned> => {
  const listed = await askList(asked)
  const unplaced: string[] = []
  const languages = await prefixesOf(asked.client, listed, listed.main, (langcode) => { unplaced.push(langcode) })
  return { languages, defaultLanguage: listed.main, unplaced, hidden: listed.hidden }
}

/**
 * Completes the options of a recording with the languages of the site. What the config gives of them stays as it is.
 *
 * @param asked - What the site is asked with.
 * @param options - The options, with or without languages.
 * @returns The options with both.
 * @throws {ConfigError} When the site does not tell enough.
 */
export const settleLanguages = async (asked: Asked, { languages: given, defaultLanguage: named, ...options }: GivenOptions): Promise<RecordOptions> => {
  const names = Object.keys(given ?? {})
  const known = named ?? (names.length === 1 ? names[0] : undefined)
  if (given && known) return { ...options, languages: given, defaultLanguage: known }
  const listed = await askList(asked)
  if (listed.hidden) asked.log(`The site has a list of languages that this reader may not read, so only ${listed.main} is recorded. Name the others in \`languages\`, with it.`)
  if (given) {
    if (!Object.hasOwn(given, listed.main)) throw new ConfigError(`The site answers in ${listed.main}, which \`languages\` does not have. Add it there, or give \`defaultLanguage\`.`)
    return { ...options, languages: given, defaultLanguage: listed.main }
  }
  const defaultLanguage = known ?? listed.main
  const languages = await prefixesOf(asked.client, listed, defaultLanguage, (langcode) => {
    throw new ConfigError(`${indexPath(langcode)} does not answer in ${langcode}, so the prefix of that language is not known. ${GIVE}`)
  })
  asked.client.addPrefixes(Object.values(languages))
  asked.log(`Languages, as the site has them: ${Object.entries(languages).map(([langcode, prefix]) => `${langcode} (${prefix ? `/${prefix}` : 'no prefix'})`).join(', ')}. The default is ${defaultLanguage}.`)
  return { ...options, languages, defaultLanguage }
}
