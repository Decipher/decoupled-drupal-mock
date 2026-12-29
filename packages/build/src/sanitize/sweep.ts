// Looks for the originals in the text of a snapshot and puts their replacements in their place. It counts what it finds
// by place. It holds the originals, so nothing of it but the counts may be written, printed or put in an error.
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

/** Where a word starts. An encoded sign before it, as in `%2F`, ends with a letter and is none. */
const START = '(?<![\\p{L}\\p{N}_])|(?<=%[\\da-f]{2})'
const END = '(?![\\p{L}\\p{N}_])'

/** The path of a file the site serves. The mock finds the file by it, so a name in it stays. */
const FILE_PATH = /(?:\/sites\/[^/\s"'<>]+\/files\/|\/system\/files\/|\b(?:public|private|temporary):\/\/)[^\s"'<>]*/g

/** The longest value that goes into the pattern. A longer one is looked for by itself, as a pattern can only hold so much. */
const LONG = 200

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** A pattern for any of some texts, the longest first, or nothing for none. */
const anyOf = (texts: Iterable<string>, start = '', end = ''): RegExp | undefined => {
  const sorted = [...new Set(texts)].sort((a, b) => b.length - a.length)
  return sorted.length ? new RegExp(`${start}(?:${sorted.map(escaped).join('|')})${end}`, 'giu') : undefined
}

/** A name as a file or a path has it: its words joined, or with a dash, an underscore or a dot between them. */
const joinedForms = ({ text }: Sought): string[] => /\s/.test(text) ? ['', '-', '_', '.'].map((sign) => text.replace(/\s+/g, sign)) : []

/** The pattern of some values, and what a match of it is replaced by. */
const replacerOf = (sought: Sought[], start?: string, end?: string): ((text: string, hit: () => void) => string) => {
  const forms = new Map(sought.flatMap(({ text, replacement, exact }) => FORMS.map((form): [string, { to: string, only: string | undefined }] => [form(text).toLowerCase(), { to: form(replacement), only: exact ? text : undefined }])).reverse())
  const pattern = anyOf(forms.keys(), start, end)
  if (!pattern) return (text) => text
  return (text, hit) => text.replace(pattern, (match) => {
    const { to, only } = forms.get(match.toLowerCase()) ?? { to: match, only: '' }
    if (only !== undefined && only !== match) return match
    hit()
    return to
  })
}

/**
 * Makes the sweeper of one snapshot.
 *
 * @param sorted - The values that are looked for, and the names that are not.
 */
export const createSweeper = ({ sought, passed, counts: values }: Sorted): Sweeper => {
  const hits = Object.fromEntries(OUTCOMES.map((outcome) => [outcome, {}])) as SweepCounts['hits']
  const count = (outcome: Outcome, place: string): void => { hits[outcome][place] = (hits[outcome][place] ?? 0) + 1 }

  const long = sought.filter(({ text }) => text.length > LONG)
  const short = sought.filter(({ text }) => text.length <= LONG)
  const from = (...sources: Array<Sought['source']>): Sought[] => short.filter(({ source }) => sources.includes(source))
  const addresses = replacerOf(from('address'))
  const words = replacerOf(from('name', 'other', 'secret'), `(?:${START})`, END)
  const secrets = replacerOf(from('secret'), `(?:${START})`, END)
  // What is left once the rest is replaced: a name in a longer word, or with its words joined.
  const names = from('name', 'address')
  const loose = anyOf(names.flatMap((name) => [...FORMS.map((form) => form(name.text)), ...joinedForms(name)]).map((text) => text.toLowerCase()))
  const exact = new Map(names.filter((name) => name.exact).map(({ text }) => [text.toLowerCase(), text]))
  const common = anyOf(passed, `(?:${START})`, END)

  const left = (text: string, place: string, outcome: Outcome): void => {
    for (const [match] of loose ? text.matchAll(loose) : []) if ((exact.get(match.toLowerCase()) ?? match) === match) count(outcome, place)
  }
  const swept = (text: string, hit: () => void): string => {
    let result = text
    for (const { text: original, replacement } of long) {
      if (!result.includes(original)) continue
      hit()
      result = result.replaceAll(original, () => replacement)
    }
    return words(addresses(result, hit), hit)
  }
  /** A stretch of text with no path of a file in it. */
  const stretch = (text: string, place: string, part: Part): string => {
    const hit = (): void => { count('replaced', place) }
    const result = part === 'configuration' ? secrets(addresses(text, hit), hit) : swept(text, hit)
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
      for (const { 0: path, index } of text.matchAll(FILE_PATH)) {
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
