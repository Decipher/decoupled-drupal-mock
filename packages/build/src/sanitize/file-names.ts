// Gives each public file another name, as a file is often named for a person, and puts it wherever the old one is. The
// name is made from the entity of the file, and never from the old name or the bytes. The old names are in memory alone.
// Nothing here may write or print one.
import { extname } from 'node:path/posix'
import { freeKey, isFields, isResource } from './document.ts'
import type { Fields } from './document.ts'
import { FORMS, escaped, inUrl } from './forms.ts'
import { hashOf } from './values.ts'

/** The entity of a public file. */
export interface FileEntity {
  id: string
  /** Its stable key, from `stableKeys`. */
  key: string
  /** Where it is below the public files, decoded. More than one when its fields do not agree. */
  paths: string[]
  /** The name it was uploaded with, which Drupal keeps when it gives the file another one. */
  filename?: string | undefined
}

export interface FileNames {
  /** The path a file has in the snapshot, by the one it has below the public files of the site. */
  pathOf: (path: string) => string
  /** The new name of the file of an entity, or nothing for an entity of no public file. */
  nameOf: (id: string) => string | undefined
  /** Gives a text with the new names in it. The folders and the queries stay. */
  text: (text: string) => string
  /** How many files have a new name. */
  count: number
}

/** The name in a path to a file that no entity describes. It has no identity to make a name from. */
export const NOT_RECORDED = 'not-recorded'

/** A slash as a path has it: plain, in a string of JSON, or in a URL inside another. */
const SLASH = '(?:\\\\?/|%(?:25)*2F)'
/** What ends a path where it is part of a URL that is encoded: a quote, a fragment, a query or a tag. */
const ENDS = '%(?:25)*(?:2[236]|3[CEF])'
const EXTENSION = /\.[\p{L}\p{N}]+$/u

const baseOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1)
const withBase = (path: string, name: string): string => `${path.slice(0, path.lastIndexOf('/') + 1)}${name}`

/** The signs of an encoded text in capitals, as they are written in both ways. */
const plainSigns = (text: string): string => text.replace(/%[\da-f]{2}/gi, (sign) => sign.toUpperCase())

/** Every way that a path is written, each with where the name of the file starts in it. */
const writtenForms = (path: string): Array<{ form: string, start: number }> => {
  const twice = (text: string): string => inUrl(inUrl(text))
  const ways = [...FORMS, encodeURIComponent, twice]
  const segments = path.split('/')
  return ways.flatMap((way) => ['/', '\\/', '%2F', '%252F'].map((slash) => {
    const written = segments.map(way)
    const form = written.join(slash)
    return { form, start: form.length - written.at(-1)!.length }
  }))
}

/** The names that are looked for, by every way they are written. */
const createIndex = () => {
  const found = new Map<string, { start: number, made: string }>()
  const extensions = new Set<string>()
  let lengths: number[] = []
  return {
    /** Takes a path or a name. The first file that has one keeps it. A word with no extension can be any word. */
    add: (path: string, made: string): void => {
      const extension = EXTENSION.exec(path)?.[0]
      if (!extension) return
      extensions.add(extension)
      for (const { form, start } of writtenForms(path)) {
        const sought = plainSigns(form)
        if (!found.has(sought)) found.set(sought, { start, made })
      }
    },
    sort: (): void => { lengths = [...new Set([...found.keys()].map(({ length }) => length))].sort((a, b) => b - a) },
    /** Finds the longest path or name that ends somewhere in a text and starts a word at or after a place. */
    endingAt: (text: string, end: number, from: number): { at: number, made: string } | undefined => {
      if (/^[\p{L}\p{N}_]/u.test(text.slice(end, end + 2)) || !extensions.has(EXTENSION.exec(text.slice(from, end))?.[0] ?? '')) return undefined
      for (const length of lengths) {
        const at = end - length
        if (at < from) continue
        const known = found.get(plainSigns(text.slice(at, end)))
        // `old-cv.pdf` is another file than `cv.pdf`.
        if (known && /(?:^|[^\p{L}\p{N}_-]|%(?:25)*[\da-f]{2})$/iu.test(text.slice(Math.max(0, at - 6), at))) return { at: at + known.start, made: known.made }
      }
      return undefined
    },
  }
}

/** A path as it is on the disk of the site, without the folder of an image style. */
const plainPath = (path: string): string => {
  let plain = path.replaceAll('\\/', '/')
  try {
    while (/%(?:25)*2F/i.test(plain)) plain = decodeURIComponent(plain)
    plain = decodeURIComponent(plain)
  } catch {
    // It is not encoded, or not well.
  }
  return plain.replace(/^styles\/[^/]+\/public\//, '')
}

/** The order of two keys: the smaller number first, where they are numbers. */
const byKey = (a: FileEntity, b: FileEntity): number => (Number(a.key) - Number(b.key)) || (a.key < b.key ? -1 : 1)

/**
 * Gives each public file its name.
 *
 * @param files - The entities of the public files.
 * @param publicPath - The path the site serves them below.
 */
export const createFileNames = (files: FileEntity[], publicPath: string): FileNames => {
  const sorted = [...files].sort(byKey)
  /** The new name of each file by its path. Two entities can be of one file, whose name is then from the first. */
  const byPath = new Map<string, string>()
  const byId = new Map<string, string>()
  for (const { id, key, paths } of sorted) {
    const name = paths.map((path) => byPath.get(path)).find(Boolean) ?? `${hashOf({ type: 'file--file', key, field: 'filename' }, 16)}${extname(paths[0]!).toLowerCase()}`
    byId.set(id, name)
    for (const path of paths) byPath.set(path, name)
  }
  const made = new Set(byPath.values())
  const index = createIndex()
  // A whole path tells more than a name, and the name on the disk more than the one it was uploaded with.
  for (const [path, name] of byPath) index.add(path, name)
  for (const [path, name] of byPath) index.add(baseOf(path), name)
  for (const { id, filename } of sorted) if (filename) index.add(filename, byId.get(id)!)
  index.sort()

  const root = publicPath.split('/').filter(Boolean).map(escaped).join(SLASH)
  const publicFile = new RegExp(`((?:${SLASH}${root}${SLASH}|\\bpublic(?::|%(?:25)*3A)${SLASH}{2}))((?:(?!${ENDS})(?:\\\\/|[^\\s"'<>\\\\?#&]))*)`, 'gi')
  /** The name for the end of a path to a public file: its own, the one it has already, or the fixed one. */
  const nameAt = (path: string, name: string): string => {
    if (made.has(name) || made.has(name.replace(EXTENSION, '')) || name.startsWith(`${NOT_RECORDED}.`)) return name
    const own = byPath.get(plainPath(path))
    if (own) return own
    const extension = EXTENSION.exec(name)?.[0]
    // What has no extension is a folder, as far as anyone can tell.
    if (!extension) return name
    return `${NOT_RECORDED}${extension.toLowerCase()}`
  }
  const inPaths = (text: string): string => text.replace(publicFile, (_, start: string, below: string) => {
    const [, folder = '', name, rest] = new RegExp(`^(.*${SLASH})?(.*?)([).,;:!\\]}|]*)$`, 'i').exec(below)!
    return `${start}${folder}${nameAt(`${folder}${name!}`, name!)}${rest!}`
  })
  const known = (text: string): string => {
    let result = ''
    let from = 0
    for (const { 0: run, index: at } of text.matchAll(/(?:\.[\p{L}\p{N}]+)+/gu)) {
      // An image style that converts a picture adds an extension, so a name can end before the last one.
      for (let end = at + run.length; end > at; end = text.lastIndexOf('.', end - 1)) {
        const found = index.endingAt(text, end, from)
        if (!found) continue
        result += `${text.slice(from, found.at)}${found.made}`
        from = end
        break
      }
    }
    return result + text.slice(from)
  }

  return {
    pathOf: (path) => withBase(path, nameAt(path, baseOf(path))),
    nameOf: (id) => byId.get(id),
    // A path with spaces in it is only a text's own when it is the whole of it.
    text: (text) => {
      const renamed = known(text)
      const alone = /^public:\/\/[^"'<>\n]* [^"'<>\n]*$/.test(renamed) && EXTENSION.test(renamed)
      return alone ? withBase(renamed, nameAt(renamed.slice('public://'.length), baseOf(renamed))) : inPaths(renamed)
    },
    count: made.size,
  }
}

/** The fields of a file entity with its own name in the ones that name it, given all of them with the new names in them. */
const renamedFields = ({ filename, uri, ...rest }: Fields, name: string): Fields => {
  const { value, url } = Object(uri) as { value?: string, url?: string }
  return {
    ...rest,
    ...(filename === undefined ? {} : { filename: name }),
    ...(uri === undefined ? {} : { uri: { ...uri as Fields, ...(value === undefined ? {} : { value: withBase(value, name) }), ...(url === undefined ? {} : { url: url.replace(/[^/?#]*(?=[?#]|$)/, () => name) }) } }),
  }
}

/**
 * A copy of a body with the new names of the files in it, in its keys too.
 *
 * @param body - A body, or a part of one. It is left as it was.
 * @param names - The names.
 */
export const renameFiles = (body: unknown, names: FileNames): unknown => {
  if (typeof body === 'string') return names.text(body)
  if (Array.isArray(body)) return body.map((item) => renameFiles(item, names))
  if (!isFields(body)) return body
  const copy: Fields = {}
  for (const [key, item] of Object.entries(body)) copy[freeKey(copy, names.text(key))] = renameFiles(item, names)
  const name = isResource(body) && body.type === 'file--file' ? names.nameOf(body.id) : undefined
  return name && isFields(copy.attributes) ? { ...copy, attributes: renamedFields(copy.attributes, name) } : copy
}
