// What changed of the site itself: Drupal, its modules, its languages and the types of its index. It is given values and
// returns what it found.
import type { Document } from 'decoupled-drupal-mock'
import type { Change, Shape } from './findings.ts'
import { both, same } from './sides.ts'
import type { Sides } from './sides.ts'

/** The change of a value, as a key to spread, or nothing. */
const changeOf = <K extends string>(key: K, from: string | undefined, to: string | undefined): Partial<Record<K, Change>> =>
  (from !== undefined && to !== undefined && from !== to ? { [key]: { from, to } } : {}) as Partial<Record<K, Change>>

/** What the names of two maps have to do with each other. */
const compareNames = <T>(a: Record<string, T>, b: Record<string, T>, differ: (a: T, b: T) => boolean = (x, y) => x !== y): { added: string[], removed: string[], changed: string[] } => ({
  added: Object.keys(b).filter((name) => !(name in a)).sort(),
  removed: Object.keys(a).filter((name) => !(name in b)).sort(),
  changed: Object.keys(b).filter((name) => name in a && differ(a[name]!, b[name]!)).sort(),
})

const pick = <U>(names: string[], valueOf: (name: string) => U): Record<string, U> => Object.fromEntries(names.map((name) => [name, valueOf(name)]))

/** The profile a manifest names when nobody could read it. */
const UNKNOWN = 'unknown'

/** Whether one side alone knows the install profile. */
export const profileIsUnknown = ({ before, after }: Sides): boolean => (before.drupal?.profile === UNKNOWN) !== (after.drupal?.profile === UNKNOWN)

export const compareDrupal = (sides: Sides): Shape['drupal'] => {
  const [a, b] = [sides.before.drupal, sides.after.drupal]
  const [from, to] = [a?.modules ?? {}, b?.modules ?? {}]
  const { added, removed, changed } = compareNames(from, to)
  const [old, now] = [a?.patches ?? {}, b?.patches ?? {}]
  return {
    ...changeOf('core', a?.core, b?.core),
    ...(profileIsUnknown(sides) ? {} : changeOf('profile', a?.profile, b?.profile)),
    modules: { added: pick(added, (name) => to[name]!), removed: pick(removed, (name) => from[name]!), updated: pick(changed, (name) => ({ from: from[name]!, to: to[name]! })) },
    patches: both(Object.keys(old), Object.keys(now)).filter((name) => !same(old[name], now[name])),
  }
}

export const compareLanguages = ({ before, after }: Sides): Shape['languages'] => {
  const [from, to] = [before.languages ?? {}, after.languages ?? {}]
  const { added, removed, changed } = compareNames(from, to)
  return { added, removed, prefixes: pick(changed, (name) => ({ from: from[name]!, to: to[name]! })), ...changeOf('default', before.defaultLanguage, after.defaultLanguage) }
}

/** The names in a `vary` header, in one order. A site can name one twice, and the case says nothing. */
const varied = (value: string): string => [...new Set(value.toLowerCase().split(',').map((name) => name.trim()))].sort().join()

export const compareCache = ({ before: { cache: from }, after: { cache: to } }: Sides): Shape['cache'] => from && to
  ? (['public', 'private'] as const).flatMap((answers) => both(Object.keys(from[answers]), Object.keys(to[answers]))
    .map((header) => ({ answers, header, from: from[answers][header] ?? null, to: to[answers][header] ?? null }))
    .filter(({ header, from, to }) => header === 'vary' ? varied(from ?? '') !== varied(to ?? '') : from !== to))
  : []

export const compareDetection = ({ before: { negotiation: from }, after: { negotiation: to } }: Sides): Pick<Shape, 'languageDetection'> => from && to && !same([from.interface, from.selected], [to.interface, to.selected]) ? { languageDetection: { from, to } } : {}

/** The address of each type in an index. */
const hrefsIn = (document: Document | undefined): Record<string, string | undefined> => Object.fromEntries(Object.entries(document?.links ?? {}).filter(([type]) => type !== 'self').map(([type, link]) => [type, link?.href]))

/** Whether a snapshot says that it leaves a type of its index out. */
const isLeftOut = ({ snapshot }: Sides['before'], type: string): boolean => snapshot?.sanitize?.types?.[type] === 'drop'

export const compareIndex = ({ before, after, languages, pair }: Sides): Shape['types'] => Object.fromEntries(languages
  .filter((langcode) => langcode in (before.languages ?? {}) && langcode in (after.languages ?? {}))
  .map((langcode) => {
    const [a, b] = pair<Document>(`index/${langcode}.json`)
    const { added, removed, changed: moved } = compareNames(hrefsIn(a), hrefsIn(b))
    return [langcode, { added, removed, moved, leftOut: [...removed.filter((type) => isLeftOut(before, type)), ...added.filter((type) => isLeftOut(after, type))].sort() }] as const
  })
  .filter(([, { added, removed, moved }]) => added.length || removed.length || moved.length))
