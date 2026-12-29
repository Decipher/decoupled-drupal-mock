// Keeps the values that were replaced, and decides which of them are looked for in the rest of a snapshot. It holds them
// in memory alone. Nothing here may be written, printed or put in an error, apart from the counts.
import type { Resource } from 'decoupled-drupal-mock'
import { isAddress } from './config-values.ts'
import { isFields } from './document.ts'
import { idOf } from './keys.ts'
import { isMachineName, plainName } from './names.ts'
import type { Change } from './replace.ts'
import { parsedJson } from './value-forms.ts'
import { standIn } from './values.ts'

/** What a value is, as that decides how it is looked for. */
type Source = 'address' | 'name' | 'secret' | 'other'

interface Original {
  text: string
  replacement: string
  source: Source
  /** The resource that held it, or none once a second one did. */
  owner: string | undefined
  /** Whether an account held it, whose replacement is then used for any other's. */
  ofAccount: boolean
  /** Set for a part of a value that says where something is or when, and not whose it is. */
  plain: boolean
}

/** A value that is looked for. */
export interface Sought {
  text: string
  replacement: string
  /** `address` is replaced wherever it is, and the others where they stand as a word. A `secret` is too in configuration. */
  source: Source
  /** Set for one word of letters alone, which only counts in the case it was written in. */
  exact: boolean
}

/** What was replaced, sorted by whether it is looked for. */
export interface Sorted {
  sought: Sought[]
  /** The names that are not looked for. Their hits are counted. */
  passed: string[]
  /** How many values are not looked for, by the reason. */
  counts: { short: number, common: number }
}

/** The words a site uses for its own things. */
export interface Vocabulary {
  /** Each word of its configuration, of its types and of its fields. */
  words: ReadonlySet<string>
  /** Each whole value of its configuration. */
  values: ReadonlySet<string>
}

/** The fewest characters a value is looked for with. */
export const SHORTEST = 6

/** Names of accounts that are the word for a role, in case the configuration that has the word was not read. */
const ROLES = new Set([
  'administrator', 'anonymous', 'authenticated', 'author', 'content', 'contributor', 'customer', 'developer', 'drupal', 'editor', 'manager', 'member', 'moderator', 'operator',
  'publisher', 'reviewer', 'student', 'subscriber', 'support', 'system', 'teacher', 'tester', 'visitor', 'webmaster', 'website',
])

/** The parts of a postal address that many people share. */
const SHARED_PARTS = new Set(['locality', 'dependent_locality', 'postal_code', 'sorting_code'])

/** A date, a UUID, or a link to something of the site's own. They tell nobody apart, and replacing one breaks what uses it. */
const REFERENCE = /^\d{4}-\d\d-\d\d(T|$)|^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$|^(entity|internal|route|base|public|private):/i

/** The words of a text. One with a dot, a dash or an underscore in it counts whole, and so does each part. */
const wordsOf = (text: string): string[] => (text.toLowerCase().match(/[\p{L}\p{N}]+(?:[_.-]+[\p{L}\p{N}]+)*/gu) ?? []).flatMap((word) => [word, ...word.split(/[_.-]+/)])

/**
 * Collects the words a site uses for its own things: all of its configuration, and the names of its types and fields.
 *
 * @param resources - Every resource of the snapshot, as it was read.
 * @param isConfig - Whether a resource is configuration.
 */
export const vocabularyOf = (resources: Iterable<Resource>, isConfig: (resource: Resource) => boolean): Vocabulary => {
  const words = new Set<string>()
  const values = new Set<string>()
  const take = (text: string): void => { for (const word of wordsOf(text)) words.add(word) }
  const walk = (value: unknown): void => {
    if (typeof value === 'string') {
      values.add(value.trim().toLowerCase())
      take(value)
    } else if (Array.isArray(value)) value.forEach(walk)
    else if (isFields(value)) {
      for (const [key, item] of Object.entries(value)) {
        take(key)
        walk(item)
      }
    }
  }
  for (const resource of resources) {
    // In a document of a module's own a key can be anything, and a name in it would then count as a word of the site.
    for (const name of [resource.type, ...Object.keys(resource.attributes ?? {}), ...Object.keys(resource.relationships ?? {})]) if (isMachineName(name)) take(name)
    if (isConfig(resource)) walk(resource.attributes)
  }
  return { words, values }
}

/**
 * The strings and numbers of a value that were replaced, each as text with what took its place and the property it was
 * in. They are originals. One that is JSON is given with the strings and numbers in it.
 */
const leavesOf = (original: unknown, replacement: unknown, property?: string): Array<{ text: string, replacement: string, property: string | undefined }> => {
  if (typeof original === 'string') {
    const text = original.trim()
    if (!text || original === replacement) return []
    const inside = parsedJson(text)
    return [
      // Where the field became null, a path stays a path and a link a link.
      { text, replacement: typeof replacement === 'string' ? replacement : standIn(text), property },
      ...(inside ? leavesOf(inside, typeof replacement === 'string' ? parsedJson(replacement) : undefined, property) : []),
    ]
  }
  // A zero says nothing, and it is what takes the place of any other number.
  if (typeof original === 'number') return original === 0 || original === replacement ? [] : [{ text: String(original), replacement: '0', property }]
  if (typeof original !== 'object' || original === null) return []
  return Object.entries(original).flatMap(([key, item]) => leavesOf(item, (Object(replacement) as Record<string, unknown>)[key], Array.isArray(original) ? property : key))
}

const sourceOf = (text: string, { by, replacer }: Change): Source => {
  if (isAddress(text)) return 'address'
  if (replacer === 'name' || replacer === 'alias') return 'name'
  return by === 'configuration' ? 'secret' : 'other'
}

/** Why a value is not looked for, or nothing for one that is. */
const passedFor = ({ text, source, owner, plain }: Original, { words, values }: Vocabulary, made: ReadonlySet<string>): keyof Sorted['counts'] | undefined => {
  if (source === 'address') return made.has(text) ? 'common' : undefined
  if (text.length < SHORTEST) return 'short'
  // One that is the same as a made-up value would take that one's place too.
  if (plain || made.has(text)) return 'common'
  const lower = text.toLowerCase()
  if (source !== 'secret' && values.has(lower)) return 'common'
  if (source === 'name') return !/\s/.test(text) && (ROLES.has(lower) || words.has(lower)) ? 'common' : undefined
  // Any other field can hold a country or a choice from a list. What several resources hold is no one person's, but a
  // secret can be in the settings of several.
  return (source === 'secret' || owner !== undefined) && /[\s\d]|^https?:/.test(text) && !REFERENCE.test(text) ? undefined : 'common'
}

export interface Originals {
  /** Takes what was replaced in a resource. */
  add: (resource: Resource, changes: Change[], isAccount: boolean) => void
  /**
   * Takes the names and the addresses of an account that is left out, which a text can still have. Its other values are not
   * taken, as one that a kept account has too would pass for a value that several people share.
   */
  addLeftOut: (account: Resource, changes: Change[]) => void
  /** Sorts what was taken by whether it is looked for. */
  sorted: (vocabulary: Vocabulary) => Sorted
}

/** Starts an empty store of originals. */
export const createOriginals = (): Originals => {
  const found = new Map<string, Original>()
  /** Every made-up value. */
  const made = new Set<string>()
  const take = (resource: Resource, changes: Change[], ofAccount: boolean, takes: (source: Source) => boolean): void => {
    const owner = idOf(resource)
    for (const change of changes) {
      const { field, replacer, original, replacement } = change
      // The time zone and the times of a sign-in are the same as others'. A metatag repeats the name of the site beside
      // the account's, which its own field gives. A relationship holds references.
      if (replacer === 'utc' || replacer === 'epoch' || plainName(field) === 'metatag' || !Object.hasOwn(resource.attributes ?? {}, field)) continue
      for (const { text, replacement: to, property } of leavesOf(original, replacement)) {
        const source = sourceOf(text, change)
        if (!takes(source)) continue
        made.add(to)
        const known = found.get(text)
        const plain = replacer === 'address' && property !== undefined && SHARED_PARTS.has(plainName(property))
        if (known) {
          if (known.owner !== owner) known.owner = undefined
          const isSecret = known.source === 'secret' || source === 'secret'
          // The name of an account is one wherever else it was replaced.
          if (ofAccount && !known.ofAccount) Object.assign(known, { replacement: to, source, ofAccount, plain })
          // So is a secret of the configuration, but for one that is such a name.
          if (isSecret && known.source === 'other') Object.assign(known, { source: 'secret', plain: false })
        } else found.set(text, { text, replacement: to, source, owner, ofAccount, plain })
      }
    }
  }
  const add: Originals['add'] = (resource, changes, isAccount) => { take(resource, changes, isAccount, () => true) }
  const addLeftOut: Originals['addLeftOut'] = (account, changes) => { take(account, changes, true, (source) => source === 'name' || source === 'address') }
  const sorted: Originals['sorted'] = (vocabulary) => {
    const result: Sorted = { sought: [], passed: [], counts: { short: 0, common: 0 } }
    for (const original of found.values()) {
      const { text, replacement, source } = original
      const reason = passedFor(original, vocabulary, made)
      if (reason) {
        result.counts[reason]++
        if (source === 'name') result.passed.push(text)
      } else result.sought.push({ text, replacement, source, exact: source === 'name' && /^\p{L}+$/u.test(text) })
    }
    return result
  }
  return { add, addLeftOut, sorted }
}
