/**
 * The public files of a snapshot: which ones there are, where the site serves them, and what is kept of each by the
 * `files` settings of the config. They are fetched last and as a visitor. A file name can be a person's, so nothing here
 * prints one.
 */

import type { Resource } from 'decoupled-drupal-mock'
import { PUBLIC_PATH } from '../public-path.ts'
import type { FilesReport } from '../sanitize/report.ts'
import { entityOf } from '../sanitize/unpublished.ts'
import { targetsOf, UUID } from '../sanitize/unreferenced.ts'
import { SiteError, StopError } from '../site/errors.ts'
import type { RecordContext } from './context.ts'
import { refusalOf } from './files.ts'
import { counted } from './progress.ts'

/** What a snapshot has of the public files: their bytes, a line about each, or nothing. */
export type FilesMode = 'bundle' | 'placeholder' | 'none'

/** The settings a config can give, under `files`. */
export interface FilesConfig {
  mode?: FilesMode
  /** The most bytes of one file. A larger one gets a placeholder. */
  maxFileBytes?: number
  /** The most bytes of all files together. One that would pass it gets a placeholder. The files that content uses go first. */
  maxTotalBytes?: number
}

/** What a snapshot says of a file that it does not have the bytes of. */
export interface Placeholder { mime: string, width?: number, height?: number }

/** The file of the dump that says where the public files are served and which of them have a placeholder. */
export const FILES_LIST = 'files.json.gz'

/** What `FILES_LIST` holds. A placeholder is listed by the path of its file below `path`, decoded, as the bytes of one are kept. */
export interface FilesList { path: string, placeholders: Record<string, Placeholder> }

type Uri = { value?: string, url?: string } | undefined
const uriOf = ({ attributes }: Resource): Uri => attributes?.uri as Uri

const PUBLIC_SCHEME = 'public://'

const decoded = (path: string): string => {
  try {
    return decodeURIComponent(path)
  } catch {
    return path
  }
}

/** The site a URL of a file is read against. */
type Site = Pick<RecordContext['options'], 'baseUrl'>

/** The URL of a file on the site, or nothing when it has none or is served from another host. */
const urlOnSite = (url: string | undefined, { baseUrl }: Site): URL | undefined => {
  if (!url || !URL.canParse(url, baseUrl)) return undefined
  const full = new URL(url, baseUrl)
  return full.host === new URL(baseUrl).host ? full : undefined
}

/** The path below which a file is served, by its URL and its place among the public files. */
const folderOf = (entity: Resource, site: Site): string | undefined => {
  const { value, url } = uriOf(entity) ?? {}
  const pathname = urlOnSite(url, site)?.pathname
  if (!pathname || !value?.startsWith(PUBLIC_SCHEME)) return undefined
  const below = value.slice(PUBLIC_SCHEME.length)
  const segments = pathname.split('/')
  const start = segments.length - below.split('/').length
  // A site that serves its files from its root would have every path of it taken for a file.
  return start > 1 && decoded(segments.slice(start).join('/')) === below ? `${segments.slice(0, start).join('/')}/` : undefined
}

/**
 * Finds the path the site serves its public files below, from the URLs it gives them. It is the one most of them have.
 *
 * @param entities - The file entities that were read.
 * @param site - The site.
 * @returns The path as a URL has it, with a slash at both ends. Drupal's usual one when no file tells.
 */
export const publicPathOf = (entities: Iterable<Resource>, site: Site): string => {
  const counts = new Map<string, number>()
  for (const entity of entities) {
    const folder = folderOf(entity, site)
    if (folder) counts.set(folder, (counts.get(folder) ?? 0) + 1)
  }
  return [...counts].sort(([a, one], [b, other]) => other - one || (a < b ? -1 : 1))[0]?.[0] ?? PUBLIC_PATH
}

/** Whether a decoded path leads out of its folder. Windows takes a backslash for a separator too. */
const climbs = (path: string): boolean => path.split(/[\\/]/).includes('..')

/** Why a file is not a public one that the site serves, or its path there and below the public files. */
const placeOf = (entity: Resource, { options, publicPath }: Pick<RecordContext, 'options' | 'publicPath'>): { url: string, path: string } | string => {
  const { value, url } = uriOf(entity) ?? {}
  if (value?.startsWith('private:')) return 'private'
  if (url && climbs(decoded(url))) return 'outside the public files'
  if (url && URL.canParse(url, options.baseUrl) && !urlOnSite(url, options)) return 'on another host'
  const full = urlOnSite(url, options)
  if (!full?.pathname.startsWith(publicPath) || (value !== undefined && !value.startsWith(PUBLIC_SCHEME))) return 'not one of the public files'
  const path = decoded(full.pathname.slice(publicPath.length))
  // A URL whose query cannot be decoded was looked at as it is written, so the path is looked at by itself too.
  if (climbs(path)) return 'outside the public files'
  return { url: `${full.pathname}${full.search}`, path }
}

/**
 * Where a public file is below the others, decoded: by its URI and by its URL, which only differ on an odd site. It has
 * none when it is no public file.
 *
 * @param entity - The entity of the file.
 * @param site - The site, and the path of its public files.
 */
export const pathsOf = (entity: Resource, site: Pick<RecordContext, 'options' | 'publicPath'>): string[] => {
  const { value } = uriOf(entity) ?? {}
  if (value !== undefined && !value.startsWith(PUBLIC_SCHEME)) return []
  const place = placeOf(entity, site)
  return [...new Set([...(value === undefined ? [] : [value.slice(PUBLIC_SCHEME.length)]), ...(typeof place === 'string' ? [] : [place.path])])]
}

/** The width and the height of each image that a field gives them for, by the id of the file. */
const dimensionsOf = (resources: Iterable<Resource>): Map<string, { width: number, height: number }> => {
  const found = new Map<string, { width: number, height: number }>()
  for (const { relationships } of resources) {
    for (const { type, id, meta } of Object.values(relationships ?? {}).flatMap(({ data }) => data ?? [])) {
      const { width, height } = (meta ?? {}) as { width?: unknown, height?: unknown }
      if (type === 'file--file' && Number(width) > 0 && Number(height) > 0) found.set(id, { width: Number(width), height: Number(height) })
    }
  }
  return found
}

/** A public file that something in the snapshot names. */
interface Wanted { url: string, placeholder: Placeholder, size: number | undefined, used: boolean }

/** Every resource that is kept, in each language. */
const resourcesOf = ({ languages }: Pick<RecordContext, 'languages'>): Resource[] => Object.values(languages).flatMap(({ resources }) => Object.values(resources).flat())

/** Every file entity that is still in what was read, in each language. */
export const filesOf = ({ languages }: Pick<RecordContext, 'languages'>): Resource[] => Object.values(languages).flatMap(({ resources }) => resources['file--file'] ?? [])

/**
 * The ids of the files that the kept content uses: the ones that a resource refers to, or a media entity that one refers
 * to. A media entity that nothing refers to uses none. A text can have either in it, by its UUID. That can be in capitals,
 * so the ids are given in lower case. There are none without a limit on all files, as no file is left out for another then.
 *
 * @param options - The config.
 * @param kept - The resources as the snapshot has them, in each language.
 */
export const filesInUse = (options: Pick<RecordContext['options'], 'files'>, kept: Resource[]): Set<string> => {
  if (options.files?.maxTotalBytes === undefined) return new Set()
  /** The copies of each media entity, by its id. */
  const media = new Map<string, Resource[]>()
  for (const resource of kept) if (entityOf(resource.type) === 'media') media.set(resource.id.toLowerCase(), [...media.get(resource.id.toLowerCase()) ?? [], resource])
  const files = new Set(kept.filter(({ type }) => type === 'file--file').map(({ id }) => id.toLowerCase()))
  const used = new Set<string>()
  const next = kept.filter(({ id }) => !media.has(id.toLowerCase()) && !files.has(id.toLowerCase()))
  for (let resource = next.pop(); resource; resource = next.pop()) {
    for (const named of [...targetsOf(resource).map((target) => target.id), ...JSON.stringify(resource.attributes ?? {}).match(UUID) ?? []]) {
      const id = named.toLowerCase()
      if (used.has(id) || !(media.has(id) || files.has(id))) continue
      used.add(id)
      next.push(...media.get(id) ?? [])
    }
  }
  return used
}

/** Counts what becomes of the files. */
const createCounts = (mode: FilesMode) => {
  const counts: FilesReport = { mode, kept: 0, bytes: 0, placeholders: {}, left: {} }
  return {
    counts,
    leaveOut: (reason: string, count = 1): void => { if (count) counts.left[reason] = (counts.left[reason] ?? 0) + count },
    replace: (reason: string, bytes = 0): void => {
      const { count, bytes: before } = counts.placeholders[reason] ?? { count: 0, bytes: 0 }
      counts.placeholders[reason] = { count: count + 1, bytes: before + bytes }
    },
  }
}
type Counter = ReturnType<typeof createCounts>

/** Finds the files to keep, by their path, with the ones that content uses first, and counts the entities whose files are not among them. */
const wantedFiles = (context: Pick<RecordContext, 'languages' | 'options' | 'publicPath'>, { unusedFiles, usedFiles }: CleanedFiles, { leaveOut }: Counter): Map<string, Wanted> => {
  const wanted = new Map<string, Wanted>()
  const dimensions = dimensionsOf(resourcesOf(context))
  const left = new Map<string, string>()
  for (const entity of filesOf(context)) {
    const place = unusedFiles.has(entity.id) ? 'nothing but an account refers to it' : placeOf(entity, context)
    if (typeof place === 'string') { left.set(entity.id, place); continue }
    const { filemime, filesize } = entity.attributes as { filemime?: string, filesize?: number }
    const known = wanted.get(place.path)
    // Two entities can be of one file, of which an image field may only name the second.
    const placeholder = { ...known?.placeholder, ...dimensions.get(entity.id), mime: filemime ?? known?.placeholder.mime ?? 'application/octet-stream' }
    wanted.set(place.path, { url: place.url, placeholder, size: filesize ?? known?.size, used: usedFiles.has(entity.id.toLowerCase()) || !!known?.used })
  }
  for (const reason of left.values()) leaveOut(reason)
  return new Map([...wanted].sort(([, a], [, b]) => Number(b.used) - Number(a.used)))
}

/** Fetches a file without credentials. It gives the reason where there is none. */
const fetchFile = async ({ client, pathOf, publicPath }: Pick<RecordContext, 'client' | 'pathOf' | 'publicPath'>, url: string): Promise<Buffer | string> => {
  let response: Response
  try {
    response = await client.request(pathOf(url), undefined, { forget: true, files: pathOf(publicPath) })
  } catch (error) {
    if (error instanceof StopError || !(error instanceof SiteError)) throw error
    return 'no answer'
  }
  return response.ok ? Buffer.from(await response.arrayBuffer()) : refusalOf(response)
}

/** The limit that a file of some size is over, once some bytes are kept, or nothing. */
const limitOver = ({ maxFileBytes = Infinity, maxTotalBytes = Infinity }: FilesConfig, kept: number, size: number): string | undefined => {
  if (size > maxFileBytes) return `over \`files.maxFileBytes\`, which is ${maxFileBytes}`
  return kept + size > maxTotalBytes ? `past \`files.maxTotalBytes\`, which is ${maxTotalBytes}` : undefined
}

/** What the sanitizing decided of the files. */
export interface CleanedFiles { unusedFiles: ReadonlySet<string>, usedFiles: ReadonlySet<string>, pathOf: (path: string) => string }

/** What the run prints of the files. */
const linesOf = ({ kept, placeholders, left }: FilesReport): string[] => [
  `${kept} public files kept`,
  ...Object.entries(placeholders).map(([reason, { count }]) => `  ${count} with a placeholder: ${reason}`),
  ...Object.entries(left).map(([reason, count]) => `  ${count} left out: ${reason}`),
]

/**
 * Keeps the public files that the snapshot names, as the config asks.
 *
 * @param context - The recording, once everything else is read.
 * @param cleaned - What the sanitizing decided of them.
 * @param cleaned.unusedFiles - The ids of file entities whose files are left out.
 * @param cleaned.usedFiles - The ids of the ones that go first, from `filesInUse`.
 * @param cleaned.pathOf - Gives the path a file has in the snapshot.
 * @returns What became of them, in counts.
 */
export const recordPublicFiles = async (context: RecordContext, cleaned: CleanedFiles = { unusedFiles: new Set(), usedFiles: filesInUse(context.options, resourcesOf(context)), pathOf: (path) => path }): Promise<FilesReport> => {
  const { options: { files: config = {} }, snapshot, publicPath, sanitizer, log } = context
  const { mode = 'bundle' } = config
  const counter = createCounts(mode)
  const { counts, leaveOut, replace } = counter
  leaveOut('private', sanitizer?.decided().drops.counts.get('file--file')?.private ?? 0)
  const wanted = new Map([...wantedFiles(context, cleaned, counter)].map(([path, file]) => [cleaned.pathOf(path), file]))
  const list: FilesList = { path: publicPath, placeholders: {} }
  const putPlaceholder = (path: string, { placeholder }: Wanted, reason: string, size?: number): void => {
    list.placeholders[path] = placeholder
    replace(reason, size)
  }
  if (mode === 'none') leaveOut('`files.mode` is `none`', wanted.size)
  if (mode === 'placeholder') for (const [path, file] of wanted) putPlaceholder(path, file, '`files.mode` is `placeholder`', file.size)
  if (mode === 'bundle') {
    for (const [path, file] of counted(context.progress, 'files', [...wanted])) {
      // The site says how large a file is, so one that is too large is not fetched.
      const over = file.size === undefined ? undefined : limitOver(config, counts.bytes, file.size)
      if (over) { putPlaceholder(path, file, over, file.size); continue }
      const bytes = await fetchFile(context, file.url)
      if (typeof bytes === 'string') { leaveOut(bytes); continue }
      const late = limitOver(config, counts.bytes, bytes.byteLength)
      if (late) { putPlaceholder(path, file, late, bytes.byteLength); continue }
      snapshot.writeBytes(`files/${path}`, bytes)
      counts.kept++
      counts.bytes += bytes.byteLength
    }
  }
  // A dump without the list has its files at the usual path and no placeholder, as a preset's.
  if (Object.keys(list.placeholders).length || (counts.kept && publicPath !== PUBLIC_PATH)) snapshot.write(FILES_LIST, list)
  for (const line of linesOf(counts)) log(line)
  return counts
}
