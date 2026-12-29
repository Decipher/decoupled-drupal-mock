import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'
import type { Document, Recorded, Resource } from 'decoupled-drupal-mock'
import { alignTo, read } from './compare/align.ts'

/** What a variant of a site answers differently from its baseline, as a build recorded both. */
export interface Overlay {
  name: string
  /** The site this was recorded from, as its manifest names it. */
  drupal: { core: string, modules: Record<string, string>, patches?: Record<string, string[]> }
  recorded: Record<string, Recorded>
  /** Recordings the variant does not have. */
  removed: string[]
  /** The types that differ, whole, by language. */
  resources: Record<string, Record<string, Resource[]>>
  /** The types the variant does not have, by language. */
  removedTypes: Record<string, string[]>
  index: Record<string, Document>
  access: Record<string, unknown>
  /** What each account may read, by the user's id, for the ones that differ. */
  accounts?: Record<string, unknown>
  /** The accounts the variant recorded no reading of, which read everything in it. */
  removedAccounts?: string[]
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

// What differs between any two recordings and means nothing: when a user last signed in, and themed error pages.
const noise = (resource: Resource): Resource => {
  if (resource.type !== 'user--user') return resource
  const { access: _access, changed: _changed, ...attributes } = (resource.attributes || {}) as Record<string, unknown>
  return { ...resource, attributes }
}
const quiet = (recording: Recorded | undefined): unknown => {
  if (!recording) return undefined
  const body = typeof recording.body === 'string' && recording.body.startsWith('<') ? '<html>' : recording.body
  // The content type is the one header a recording keeps.
  return { status: recording.status, type: recording.headers?.['content-type'], body }
}

/**
 * The difference between two builds of the same site.
 *
 * @param base - The baseline's build directory.
 * @param variant - The variant's build directory.
 * @param name - What the overlay is called.
 * @returns The overlay.
 */
export const diffBuilds = (base: string, variant: string, name: string): Overlay => {
  const manifest = read<{ drupal: Overlay['drupal'], languages: Record<string, string> }>(variant, 'manifest.json')
  if (!manifest) throw new Error(`${variant} has no manifest.json: it is not a finished build.`)
  const align = alignTo(base, variant)
  const readVariant = <T>(file: string): T | undefined => {
    const value = read<T>(variant, file)
    return value === undefined ? undefined : align(value) as T
  }
  const fromRecorded = read<Record<string, Recorded>>(base, 'recorded/routes.json.gz') || {}
  const toRecordedFile = readVariant<Record<string, Recorded>>('recorded/routes.json.gz')
  // A variant without the recordings its baseline has is a crawl that failed, not a site that answers nothing.
  if (Object.keys(fromRecorded).length && !toRecordedFile) throw new Error(`${variant} has no recorded/routes.json.gz, which ${base} has: build the variant again.`)
  const toRecorded = toRecordedFile || {}
  const overlay: Overlay = { name, drupal: manifest.drupal, recorded: {}, removed: [], resources: {}, removedTypes: {}, index: {}, access: {} }
  for (const [key, recording] of Object.entries(toRecorded)) if (!same(quiet(fromRecorded[key]), quiet(recording))) overlay.recorded[key] = recording
  overlay.removed = Object.keys(fromRecorded).filter((key) => !(key in toRecorded))
  for (const langcode of Object.keys(manifest.languages)) {
    const types = new Set<string>()
    for (const dir of [base, variant]) {
      try {
        for (const file of readdirSync(join(dir, 'resources', langcode))) types.add(file.replace(/\.json\.gz$/, ''))
      } catch {
        // A language with no resources.
      }
    }
    for (const type of types) {
      const from = read<Resource[]>(base, `resources/${langcode}/${type}.json.gz`) || []
      const to = readVariant<Resource[]>(`resources/${langcode}/${type}.json.gz`)
      // A type the variant lacks is gone, not an empty collection.
      if (!to) (overlay.removedTypes[langcode] ||= []).push(type)
      else if (!same(from.map(noise), to.map(noise))) (overlay.resources[langcode] ||= {})[type] = to
    }
    const fromIndex = read<Document>(base, `index/${langcode}.json`)
    const toIndex = readVariant<Document>(`index/${langcode}.json`)
    if (toIndex && !same(fromIndex, toIndex)) overlay.index[langcode] = toIndex
    const fromAccess = read<unknown>(base, `access/${langcode}.json.gz`)
    const toAccess = readVariant<unknown>(`access/${langcode}.json.gz`)
    if (!same(fromAccess, toAccess)) overlay.access[langcode] = toAccess ?? {}
  }
  const fromAccounts = read<Record<string, unknown>>(base, 'accounts.json.gz') || {}
  const toAccounts = readVariant<Record<string, unknown>>('accounts.json.gz') || {}
  const accounts = Object.entries(toAccounts).filter(([id, access]) => !same(fromAccounts[id], access))
  if (accounts.length) overlay.accounts = Object.fromEntries(accounts)
  const removedAccounts = Object.keys(fromAccounts).filter((id) => !(id in toAccounts))
  if (removedAccounts.length) overlay.removedAccounts = removedAccounts
  return overlay
}

const hashInto = (out: string, file: string, bytes: Buffer): void => {
  const manifestFile = join(out, 'manifest.json')
  let manifest: Record<string, string> = {}
  try {
    manifest = JSON.parse(readFileSync(manifestFile, 'utf8')) as Record<string, string>
  } catch {
    // The first overlay written here.
  }
  manifest[file] = createHash('sha256').update(bytes).digest('hex')
  writeFileSync(manifestFile, `${JSON.stringify(Object.fromEntries(Object.entries(manifest).sort()), null, 2)}\n`)
}

/**
 * Writes an overlay into a directory of overlays, named with its hash in that directory's `manifest.json`.
 *
 * @param overlay - The overlay.
 * @param out - The directory: `<name>.json.gz` is the overlay.
 */
export const writeOverlay = (overlay: Overlay, out: string): void => {
  mkdirSync(out, { recursive: true })
  const bytes = gzipSync(Buffer.from(JSON.stringify(overlay)), { level: 9 })
  writeFileSync(join(out, `${overlay.name}.json.gz`), bytes)
  hashInto(out, `${overlay.name}.json.gz`, bytes)
}

/**
 * Puts the variant site's real answers beside its overlay, in the baseline's terms as the overlay is, where a test
 * replays them against the baseline plus the overlay. Named with its hash in the directory's manifest, so the bytes
 * replayed are the bytes recorded.
 *
 * @param recording - The variant build's `reads.json.gz` or `writes.json.gz`.
 * @param out - The directory of overlays: the reads are `oracle/<name>.json.gz`, and the writes `oracle/<name>.writes.json.gz`.
 * @param name - The overlay's name.
 * @param align - What the overlay was read through, from `alignTo`.
 * @param kind - Whether the recording holds the reads or the write scripts.
 */
export const publishOverlayRecording = (recording: string, out: string, name: string, align: (value: unknown) => unknown = (value) => value, kind: 'reads' | 'writes' = 'reads'): void => {
  const entries = align(JSON.parse(gunzipSync(readFileSync(recording)).toString('utf8')))
  const bytes = gzipSync(Buffer.from(JSON.stringify(entries)), { level: 9 })
  const file = `oracle/${name}${kind === 'writes' ? '.writes' : ''}.json.gz`
  mkdirSync(join(out, 'oracle'), { recursive: true })
  writeFileSync(join(out, file), bytes)
  hashInto(out, file, bytes)
}

/**
 * Moves an overlay and its recordings onto a rebuilt baseline. A rebuild makes every UUID and install time afresh, so
 * an overlay aligned to the old build names entities the new one does not have. Each is matched as `alignTo` matches
 * them, by internal id or machine name.
 *
 * @param from - The baseline the overlay was made against, such as the preset's dump before the rebuild.
 * @param to - The rebuilt baseline.
 * @param name - The overlay's name.
 * @param out - The directory of overlays that holds it.
 * @returns The files rewritten, relative to `out`.
 */
export const realignOverlay = (from: string, to: string, name: string, out: string): string[] => {
  const align = alignTo(to, from)
  const files = [`${name}.json.gz`, `oracle/${name}.json.gz`, `oracle/${name}.writes.json.gz`].filter((file) => existsSync(join(out, file)))
  if (!files.includes(`${name}.json.gz`)) throw new Error(`No overlay named ${name} in ${out}.`)
  // Every file is read and aligned before any is written: one that cannot be read leaves the overlay as it was, not
  // half on each baseline.
  const written = files.map((file) => [file, gzipSync(Buffer.from(JSON.stringify(align(read<unknown>(out, file)))), { level: 9 })] as const)
  for (const [file, bytes] of written) {
    writeFileSync(join(out, file), bytes)
    hashInto(out, file, bytes)
  }
  return files
}

/**
 * Takes away an overlay's write recordings and their hash, for a variant built again without write scripts: scripts
 * left from an earlier build would be replayed against an overlay they were not recorded with.
 *
 * @param out - The directory of overlays.
 * @param name - The overlay's name.
 */
export const dropOverlayWrites = (out: string, name: string): void => {
  const file = `oracle/${name}.writes.json.gz`
  rmSync(join(out, file), { force: true })
  const manifestFile = join(out, 'manifest.json')
  if (!existsSync(manifestFile)) return
  const { [file]: _dropped, ...manifest } = JSON.parse(readFileSync(manifestFile, 'utf8')) as Record<string, string>
  writeFileSync(manifestFile, `${JSON.stringify(Object.fromEntries(Object.entries(manifest).sort()), null, 2)}\n`)
}
