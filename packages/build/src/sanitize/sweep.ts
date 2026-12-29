// Looks for the originals in the text of a snapshot and puts their replacements in their place. It counts what it finds
// by place. It holds the originals, so nothing of it but the counts may be written, printed or put in an error.
import { PUBLIC_PATH } from '../public-path.ts'
import type { Sorted, Sought } from './originals.ts'

/** What became of a hit. */
export const OUTCOMES = ['replaced', 'common', 'configuration', 'file', 'joined'] as const
export type Outcome = typeof OUTCOMES[number]

/** What was found, by place. A place is a type and a field, or a family of routes. */
export interface SweepCounts {
  /** How many values were looked for, and how many were not as they are too short or too common. */
  values: { sought: number, short: number, common: number }
  /**
   * `replaced` is what the sweep replaced. The rest it left: a name that is too short or too common, a name in
   * configuration, one in the path of a file, and one inside a longer word.
   */
  hits: Record<Outcome, Record<string, number>>
}

/** What a text is part of. `file` is the path or the name of a file. */
export type Part = 'content' | 'configuration' | 'file'

export interface Sweeper {
  /** Gives a text with the originals replaced, and counts what it finds at a place. */
  text: (text: string, place: string, part: Part) => string
  /** Whether a text has a value that is looked for, in any form. */
  holds: (text: string) => boolean
  /** Gives a text with every original replaced, and counts nothing. For a text about the snapshot. */
  mask: (text: string) => string
  /** The counts as they are now. */
  counts: () => SweepCounts
}

/** A way to write a value: as it is, in HTML, or in a URL. */
type Form = (text: string) => string

const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }
const inUrl: Form = (text) => encodeURIComponent(text).replace(/[!'()*]/g, (sign) => `%${sign.charCodeAt(0).toString(16)}`)
const FORMS: Form[] = [(text) => text, (text) => text.replace(/[&<>"']/g, (sign) => ENTITIES[sign]!), inUrl, (text) => inUrl(text).replaceAll('%20', '+')]

/** A text with its encoded signs in capitals, as `%c3` and `%C3` are the same one. */
const sameSigns = (text: string): string => text.replace(/%[\da-f]{2}/gi, (sign) => sign.toUpperCase())

/** Where a word starts. An encoded sign before it, as in `%2F`, ends with a letter and is none. */
const START = '(?<![\\p{L}\\p{N}_])|(?<=%[\\da-f]{2})'
const END = '(?![\\p{L}\\p{N}_])'

/** The longest value that goes into the pattern. A longer one is looked for by itself, as a pattern can only hold so much. */
const LONG = 200

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The path of a file the site serves. The mock finds the file by it, so a name in it stays. */
const filePathBelow = (publicPath: string): RegExp => new RegExp(`(?:${escaped(publicPath)}|/sites/[^/\\s"'<>]+/files/|/system/files/|\\b(?:public|private|temporary)://)[^\\s"'<>]*`, 'g')

/** A pattern for any of some texts, the longest first, or nothing for none. */
const anyOf = (texts: Iterable<string>, start = '', end = ''): RegExp | undefined => {
  const sorted = [...new Set(texts)].sort((a, b) => b.length - a.length)
  return sorted.length ? new RegExp(`${start}(?:${sorted.map(escaped).join('|')})${end}`, 'giu') : undefined
}

/** A name as a file or a path has it: its words joined, or with a dash, an underscore or a dot between them. */
const joinedForms = ({ text }: Sought): string[] => /\s/.test(text) ? ['', '-', '_', '.'].map((sign) => text.replace(/\s+/g, sign)) : []

/** What a form of a value is replaced by. `only` is the one spelling that counts, where the case matters. */
interface Replaced { to: string, only: string | undefined }

/** The pattern of some values, and what a match of it is replaced by. */
const replacerOf = (sought: Sought[], start?: string, end?: string): ((text: string, hit: () => void) => string) => {
  const forms = new Map<string, Replaced[]>()
  for (const form of FORMS) {
    for (const { text, replacement, exact } of sought) {
      const key = form(text).toLowerCase()
      forms.set(key, [...forms.get(key) ?? [], { to: form(replacement), only: exact ? sameSigns(form(text)) : undefined }])
    }
  }
  const pattern = anyOf(forms.keys(), start, end)
  if (!pattern) return (text) => text
  return (text, hit) => text.replace(pattern, (match) => {
    // Two accounts can have the same name in another case.
    const found = forms.get(match.toLowerCase())?.find(({ only }) => only === undefined || only === sameSigns(match))
    if (!found) return match
    hit()
    return found.to
  })
}

/** Replaces values that are too long for the pattern, in each form. The longest go first, as one can hold another. */
const longReplacerOf = (sought: Sought[]): ((text: string, hit: () => void) => string) => {
  const forms = new Map<string, string>()
  for (const form of FORMS) {
    for (const { text, replacement } of sought) {
      // A site can write an encoded sign in small letters.
      for (const written of [form(text), form(text).replace(/%[\dA-F]{2}/g, (sign) => sign.toLowerCase())]) if (!forms.has(written)) forms.set(written, form(replacement))
    }
  }
  const sorted = [...forms].sort(([a], [b]) => b.length - a.length)
  return (text, hit) => sorted.reduce((result, [written, to]) => {
    if (written.length > result.length || !result.includes(written)) return result
    hit()
    return result.replaceAll(written, () => to)
  }, text)
}

/**
 * Makes the sweeper of one snapshot.
 *
 * @param sorted - The values that are looked for, and the names that are not.
 * @param publicPath - The path the site serves its public files below.
 */
export const createSweeper = ({ sought, passed, counts: values }: Sorted, publicPath = PUBLIC_PATH): Sweeper => {
  const filePath = filePathBelow(publicPath)
  const hits = Object.fromEntries(OUTCOMES.map((outcome) => [outcome, {}])) as SweepCounts['hits']
  const count = (outcome: Outcome, place: string): void => { hits[outcome][place] = (hits[outcome][place] ?? 0) + 1 }

  const long = sought.filter(({ text }) => text.length > LONG)
  const short = sought.filter(({ text }) => text.length <= LONG)
  const longValues = longReplacerOf(long)
  const longSecrets = longReplacerOf(long.filter(({ source }) => source === 'secret' || source === 'address'))
  const from = (...sources: Array<Sought['source']>): Sought[] => short.filter(({ source }) => sources.includes(source))
  const addresses = replacerOf(from('address'))
  const words = replacerOf(from('name', 'other', 'secret'), `(?:${START})`, END)
  const secrets = replacerOf(from('secret'), `(?:${START})`, END)
  // What is left once the rest is replaced: a name in a longer word, or with its words joined.
  const names = from('name', 'address')
  const loose = anyOf(names.flatMap((name) => [...FORMS.map((form) => form(name.text)), ...joinedForms(name)]).map((text) => text.toLowerCase()))
  const spelt = names.filter((name) => name.exact).flatMap(({ text }) => FORMS.map((form) => sameSigns(form(text))))
  const [exact, anyCase] = [new Set(spelt), new Set(spelt.map((text) => text.toLowerCase()))]
  const common = anyOf(passed, `(?:${START})`, END)

  const left = (text: string, place: string, outcome: Outcome): void => {
    for (const [match] of loose ? text.matchAll(loose) : []) if (exact.has(sameSigns(match)) || !anyCase.has(match.toLowerCase())) count(outcome, place)
  }
  const swept = (text: string, hit: () => void): string => words(addresses(longValues(text, hit), hit), hit)
  /** A stretch of text with no path of a file in it. */
  const stretch = (text: string, place: string, part: Part): string => {
    const hit = (): void => { count('replaced', place) }
    const result = part === 'configuration' ? secrets(addresses(longSecrets(text, hit), hit), hit) : swept(text, hit)
    left(result, place, part === 'configuration' ? 'configuration' : 'joined')
    return result
  }

  return {
    text: (text, place, part) => {
      for (const _ of common ? text.matchAll(common) : []) count('common', place)
      if (part === 'file') {
        left(text, place, 'file')
        return text
      }
      let result = ''
      let at = 0
      for (const { 0: path, index } of text.matchAll(filePath)) {
        result += stretch(text.slice(at, index), place, part)
        left(path, place, 'file')
        result += path
        at = index + path.length
      }
      return result + stretch(text.slice(at), place, part)
    },
    holds: (text) => {
      let held = false
      swept(text, () => { held = true })
      return held
    },
    mask: (text) => swept(text, () => undefined),
    counts: () => structuredClone({ values: { sought: sought.length, ...values }, hits }),
  }
}
