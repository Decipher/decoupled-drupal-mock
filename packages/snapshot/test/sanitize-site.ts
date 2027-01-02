/** A small Drupal for the tests of a sanitized recording, and a way to record it with the command. */

import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import type { Access, Manifest, Recorded, Resource } from 'decoupled-drupal-mock'
import { main } from '../src/cli'
import type { Report } from '../src/sanitize/report'
import { lines, serve } from './serve'
import type { Answer } from './serve'

/** The setting that turns sanitizing off. */
export const OFF = { profile: 'off', acknowledge: 'unsanitized' }

/** A config that asks for unpublished content, unless it says something of that itself or turns sanitizing off. */
export const withDrafts = (config: Record<string, unknown> = {}): Record<string, unknown> => config.sanitize === OFF ? config : { ...config, sanitize: { unpublished: 'roles', ...config.sanitize as object | undefined } }

/** A resource of the site, with what a visitor gets of it: all by default, none of it, or another copy. */
export interface Row { resource: Resource, visitor?: 'none' | Resource, onlyIn?: string }

export interface Site {
  /** The resources of each type. */
  types: Record<string, Row[]>
  /** The types a filter may go into at any depth, as Drupal has it for configuration. */
  config?: string[]
  /** The ids that a list of a type names as omitted, for every reader. Nobody gets the resources. */
  omits?: Record<string, string[]>
  /**
   * The types whose lists are cut into pages before what the reader may not see is left out, without a word of it, as Drupal
   * does with content. The default order is the one of `types`. A list can be sorted by `id` and by any attribute that each has.
   */
  pages?: string[]
  /** What a module adds to the links of the index. An address is given without the prefix of a language. */
  links?: Record<string, { href: string, meta?: unknown }>
  /** The types whose list a visitor is refused. */
  forbids?: string[]
  /** Answers by path, before anything else. A function is given whether the administrator asks. */
  more?: Record<string, Answer | ((admin: boolean) => Answer)>
  /** The answer to any path that nothing else here answers. It is a 404 by default. */
  rest?: Answer
}

export const resource = (type: string, id: string, attributes: Record<string, unknown> = {}, relationships: Record<string, unknown> = {}): Resource =>
  ({ type, id, links: { self: { href: `/jsonapi/${type.replace('--', '/')}/${id}` } }, attributes, relationships }) as Resource
export const row = (...given: Parameters<typeof resource>): Row => ({ resource: resource(...given) })

/** What Drupal says of the resources it omits, given their paths. Its keys are other ones in every answer. */
export const omitted = (...paths: string[]) => ({ omitted: { detail: 'Some resources have been omitted.', links: { help: { href: 'https://www.drupal.org/docs' }, ...Object.fromEntries(paths.map((href, index) => [`item--${index}`, { href, meta: { rel: 'item' } }])) } } })

const failure = (status: number, detail: string): Answer => ({ status, body: { errors: [{ status: String(status), detail }] } })

/** The rows of a type in the order of some keys, or nothing where one of them has no such attribute. */
const sortedRows = (rows: Row[], keys: string[]): Row[] | undefined => {
  const valueOf = ({ resource }: Row, key: string): string | number => {
    const name = key.replace('-', '')
    return name === 'id' ? resource.id : (resource.attributes as Record<string, string | number>)[name]!
  }
  if (rows.some((one) => keys.some((key) => valueOf(one, key) === undefined))) return undefined
  const compare = (a: Row, b: Row): number => keys.map((key) => (valueOf(a, key) < valueOf(b, key) ? -1 : valueOf(a, key) > valueOf(b, key) ? 1 : 0) * (key.startsWith('-') ? -1 : 1)).find(Boolean) ?? 0
  return [...rows].sort(compare)
}

/** Answers a type's collection, or one resource of it. */
const typeAnswer = ({ types, config = [], omits, pages, forbids }: Site, type: string, id: string, query: URLSearchParams, reader: { admin: boolean, langcode: string }): Answer => {
  const rows = types[type]!.filter(({ onlyIn }) => !onlyIn || onlyIn === reader.langcode)
  const read = ({ resource, visitor }: Row): Resource[] => reader.admin || !visitor ? [resource] : visitor === 'none' ? [] : [visitor]
  if (id) {
    const found = rows.find(({ resource }) => resource.id === id)
    if (!found) return failure(404, 'Not found.')
    const [data] = read(found)
    return data ? { body: { data } } : failure(403, 'The current user is not allowed to GET the selected resource. It is hidden.')
  }
  if (!reader.admin && forbids?.includes(type)) return failure(403, 'Not authorized.')
  const uid = query.get('filter[drupal_internal__uid]')
  if (uid && uid !== 'x') return reader.admin ? { body: { data: rows.flatMap(read).filter(({ attributes }) => String(attributes!.drupal_internal__uid) === uid) } } : failure(403, 'Not authorized.')
  if (query.has('filter[id.decoupled_drupal_mock]') && !config.includes(type)) return failure(400, 'Invalid.')
  if ([...query.keys()].some((key) => /^filter\[[^\]]+\]$/.test(key))) return { body: { data: [] } }
  if (pages?.includes(type)) {
    const [offset, limit, sort] = [Number(query.get('page[offset]') ?? 0), Number(query.get('page[limit]') ?? 50), query.get('sort')]
    const list = sort ? sortedRows(rows, sort.split(',')) : rows
    if (!list) return failure(400, 'Invalid nested filtering. The field does not exist.')
    const next = `${reader.langcode === 'en' ? '' : `/${reader.langcode}`}/jsonapi/${type.replace('--', '/')}?${sort ? `sort=${encodeURIComponent(sort)}&` : ''}page%5Boffset%5D=${offset + limit}&page%5Blimit%5D=${limit}`
    return { body: { data: list.slice(offset, offset + limit).flatMap(read), links: list.length > offset + limit ? { next: { href: next } } : {} } }
  }
  const named = omits?.[type]?.map((id) => `/jsonapi/${type.replace('--', '/')}/${id}`)
  return { body: { data: rows.flatMap(read), ...(named ? { meta: omitted(...named) } : {}) } }
}

/** Every string of every file below a folder, those inside gzipped ones too. */
const textOf = (folder: string): string => existsSync(folder) ? (readdirSync(folder, { recursive: true, withFileTypes: true })).filter((file) => file.isFile()).map((file) => {
  const bytes = readFileSync(join(file.parentPath, file.name))
  return (file.name.endsWith('.gz') ? gunzipSync(bytes) : bytes).toString('utf8')
}).join('\n') : ''

/** Starts a site, which is read in English, and in Spanish under `/es`. */
export const serveSite = (site: Site): ReturnType<typeof serve> => serve(({ url, headers }) => {
  const [, prefix = '', path = ''] = /^(\/es)?(\/.*)$/.exec(url)!
  const answer = site.more?.[url]
  if (answer) return typeof answer === 'function' ? answer(!!headers.authorization) : answer
  const { pathname, searchParams } = new URL(path, 'http://site.test')
  if (pathname === '/jsonapi') return { headers: { 'cache-control': 'max-age=60, public' }, body: { links: { ...Object.fromEntries(Object.keys(site.types).map((type) => [type, { href: `${prefix}/jsonapi/${type.replace('--', '/')}` }])), ...Object.fromEntries(Object.entries(site.links ?? {}).map(([name, link]) => [name, { ...link, href: `${prefix}${link.href}` }])) } } }
  const [, entity, bundle, id = ''] = /^\/jsonapi\/([^/]+)\/([^/]+)(?:\/([^/]+))?$/.exec(pathname) ?? []
  const type = `${entity}--${bundle}`
  return type in site.types ? typeAnswer(site, type, id, searchParams, { admin: !!headers.authorization, langcode: prefix ? 'es' : 'en' }) : site.rest
})

/**
 * Records a site with the `record` command.
 *
 * @param site - The site. It is read in English, and in Spanish under `/es`.
 * @param config - Keys of the config over the ones every run has.
 * @param options - Who reads it, the lines of a requests file, whether the config turns sanitizing off, and the options of the command.
 */
export const recordSiteOf = async (site: Site, config: Record<string, unknown> = {}, { visitor, requests, unsanitized, flags = [] }: { visitor?: boolean, requests?: string[], unsanitized?: boolean, flags?: string[] } = {}) => {
  const { base, seen } = await serveSite(site)
  const dir = mkdtempSync(join(tmpdir(), 'sanitized-'))
  const dump = join(dir, 'dump')
  if (requests) writeFileSync(join(dir, 'requests.txt'), requests.join('\n'))
  writeFileSync(join(dir, 'config.json'), JSON.stringify({
    name: 's', baseUrl: base, out: dump, languages: { en: '', es: 'es' }, defaultLanguage: 'en', drupal: { core: '11.0.0', profile: 'minimal', modules: {} }, hiddenFields: false,
    ...(visitor ? {} : { access: { level: 'administrator', token: 'given' } }), ...(requests ? { requests: join(dir, 'requests.txt'), oracleOut: join(dir, 'oracle') } : {}), ...config, ...(unsanitized ? { sanitize: OFF } : {}),
  }))
  const out: string[] = []
  const err: string[] = []
  const never = (): never => { throw new Error('called') }
  const code = await main(['record', join(dir, 'config.json'), ...flags], {}, { stdout: (line) => out.push(line), stderr: (line) => { out.push(line); err.push(line) }, drush: never, crawl: never })
  const read = <T>(folder: string, file: string): T | undefined => existsSync(join(folder, file)) ? JSON.parse(gunzipSync(readFileSync(join(folder, file))).toString('utf8')) as T : undefined
  return {
    code,
    /** Every line that was printed, and those of them on standard error. */
    out,
    err,
    /** Where the config, the snapshot and its recordings are. */
    folder: dir,
    lines: () => lines(seen),
    seen,
    manifest: () => JSON.parse(readFileSync(join(dump, 'manifest.json'), 'utf8')) as Manifest,
    /** A gzipped file of the snapshot, or nothing when it has none of that name. */
    read: <T>(file: string) => read<T>(dump, file),
    /** The resources of a type, or nothing when the snapshot has no file for it. */
    resources: (type: string, langcode = 'en') => read<Resource[]>(dump, `resources/${langcode}/${type}.json.gz`),
    access: (langcode = 'en') => read<Record<string, Access>>(dump, `access/${langcode}.json.gz`) ?? {},
    filters: () => read<Record<string, unknown>>(dump, 'filters.json.gz')!,
    recorded: () => read<Record<string, Recorded>>(dump, 'recorded/routes.json.gz')!,
    reads: () => read<Array<Recorded & { request: string }>>(join(dir, 'oracle'), 'reads.json.gz')!,
    /** Everything that was written or printed. */
    everything: () => [textOf(dump), textOf(`${dump}.report`), textOf(join(dir, 'oracle')), ...out].join('\n'),
    /** The report, as JSON and as Markdown, or nothing where there is none. */
    report: () => {
      if (!existsSync(`${dump}.report`)) return undefined
      const json = JSON.parse(readFileSync(`${dump}.report/report.json`, 'utf8')) as Report
      // No rule may make a value that its field cannot hold, whatever a test is about.
      if (json.invalid.length) throw new Error(`Replacements that are not valid: ${json.invalid.join(', ')}`)
      return { json, markdown: readFileSync(`${dump}.report/report.md`, 'utf8') }
    },
    /** What is beside the config once the command is done. */
    beside: () => readdirSync(dir).sort(),
    files: () => existsSync(join(dump, 'files')) ? readdirSync(join(dump, 'files')) : [],
  }
}
