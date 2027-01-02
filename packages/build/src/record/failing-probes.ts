/**
 * Spares the site the filters that it is known to fail at, as Drupal logs each one as an error. One of a kind is asked, and
 * what the site said to it stands for the others. It sends nothing, and only says which filter need not be sent.
 */

import type { Resource } from 'decoupled-drupal-mock'

/** What a filter goes by: a field, or a property of one. */
export interface ProbePath {
  field: string
  /** The property, where the path has one. */
  specifier?: string | undefined
  /** All that Drupal says a path to the field must end with. None for a filter by the field alone. */
  specifiers?: string[] | undefined
}

/** A filter that need not be sent. It has the site's words for one like it, or none where nothing tells what it would say. */
export interface Foretold { detail?: string }

/** What is known of the filters of one type. */
export interface SparedType {
  /** What the site would say to a filter, or nothing for one that has to be asked. */
  foretold: (path: ProbePath) => Foretold | undefined
  /** Takes the site's words for a filter that it failed at. */
  failed: (path: ProbePath, detail: string) => void
}

/** The filters of one run. */
export interface FailingProbes {
  /**
   * Starts on a type.
   *
   * @param type - The resource type.
   * @param resources - What the build read of it.
   * @param isConfig - Whether it is configuration.
   */
  of: (type: string, resources: Resource[], isConfig: boolean) => SparedType
  /** What to print of the whole run, or nothing where no filter failed. */
  lines: () => string[]
}

/** Asks everything, as a build of a preset does. Its site is a throwaway one. */
export const ASK_ALL: SparedType = { foretold: () => undefined, failed: () => undefined }

/** How many filters of a type may fail in one way before the rest that can fail are left. */
const MOST = 3

/**
 * The properties that core works out when a value is read, so that no database column has them. One fails on every field
 * that has it. Each was seen to in the presets, and `meta.target_uuid` on sites with Drupal Canvas.
 */
const COMPUTED = /^(processed|summary_processed|resolvable_uri|meta\.target_uuid|cid|last_comment_\w+|comment_count)$/

/** Drupal's words for a field without a storage definition. It says so before it looks at the property. */
const NO_STORAGE = /isMultiple\(\) on null/

/** The words of a failure without the names and numbers in them. */
const kindOf = (detail: string): string => detail.replace(/(["'`]).*?\1/g, '*').replace(/\d+/g, '0').slice(0, 80)

/** What tells a filter that fails from the ones that do not, on any type of the site or on those of one entity type. */
const keyOf = (type: string, { field, specifier, specifiers }: ProbePath): string => {
  if (!specifiers) return `${type.split('--')[0]} ${field}`
  return specifier && COMPUTED.test(specifier) ? specifier : `${field} ${specifiers.join()} ${specifier}`
}

/** The key of every path below a field that has no storage. */
const wholeKey = ({ field, specifiers }: ProbePath): string => `${field} ${specifiers?.join()} *`

const isObject = (value: unknown): boolean => typeof value === 'object' && value !== null

/**
 * Starts a run's record of the filters that fail.
 *
 * @param log - Takes a line when no more of a type is tried.
 */
export const createFailingProbes = (log: (line: string) => void): FailingProbes => {
  /** The words of each failure, by what tells the filters like it, with the field it was for. */
  const known = new Map<string, { detail: string, field: string }>()
  const spared = new Set<string>()
  let failures = 0
  /** Whether the site failed at a value of configuration that is a list or a map. */
  let failsAtLists = false

  const of: FailingProbes['of'] = (type, resources, isConfig) => {
    const lists = new Set(resources.flatMap(({ attributes }) => Object.entries(attributes ?? {}).filter(([, value]) => isObject(value)).map(([name]) => name)))
    const links = new Set(resources.flatMap(({ relationships }) => Object.keys(relationships ?? {})))
    const kinds = new Map<string, number>()
    let atList: string | undefined
    let isOver = false

    const find = (path: ProbePath): Foretold | undefined => {
      const { field, specifiers } = path
      if (isConfig && lists.has(field)) return atList !== undefined ? { detail: atList } : failsAtLists ? {} : undefined
      const found = (specifiers ? known.get(wholeKey(path)) : undefined) ?? known.get(keyOf(type, path))
      if (found) return { detail: found.detail.replaceAll(`'${found.field}'`, `'${field}'`) }
      // Drupal refuses a path that ends too soon before it asks the database, so that tells what the path must end with.
      return isOver && (specifiers || !(lists.has(field) || links.has(field))) ? {} : undefined
    }
    return {
      foretold: (path) => {
        const found = find(path)
        if (found) spared.add([type, path.field, path.specifier].join(' '))
        return found
      },
      failed: (path, detail) => {
        failures++
        if (isConfig && lists.has(path.field)) {
          atList = detail
          failsAtLists = true
          return
        }
        known.set(path.specifiers && NO_STORAGE.test(detail) ? wholeKey(path) : keyOf(type, path), { detail, field: path.field })
        // Each of these fails once in a run, so it says nothing of the rest of the type.
        if (path.specifier && COMPUTED.test(path.specifier)) return
        const count = (kinds.get(kindOf(detail)) ?? 0) + 1
        kinds.set(kindOf(detail), count)
        if (count < MOST || isOver) return
        isOver = true
        log(`  ${type}: ${MOST} filters failed in one way, so no more that can fail are tried on it`)
      },
    }
  }
  return {
    of,
    lines: () => failures ? [`Filters that the site failed to answer, which it can have logged as errors: ${failures}. Not tried, as others like them failed: ${spared.size}`] : [],
  }
}
