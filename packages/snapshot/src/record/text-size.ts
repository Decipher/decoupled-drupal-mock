/**
 * How much text the resources of a type have. The recorder and the mock each make one text of them, and Node limits how
 * long a text can be. So a type that would pass it stops the recording while it is read, and not at its end.
 */

import type { Resource } from 'decoupled-drupal-mock'
import { ConfigError } from '../exit.ts'

/**
 * The most characters that a type may have in one language. Node allows a text of 536,870,888. The rest is kept for what
 * the text gains before it is written, such as a longer origin in each link and longer names of files.
 */
export const MOST_TEXT = 500_000_000

const tooLong = (type: string, read: number, most: number): ConfigError => new ConfigError([
  `${type} has too much text for a snapshot. The first ${read} resources that were read have more than ${most / 1e6} million characters, which is the most that a snapshot can hold of a type in one language. Nothing was written.`,
  `Limit the type in the config, and record again: \`"limits": { "${type}": { "newest": 500 } }\`.`,
].join('\n'))

/** The resources of a type, as they are read. */
export interface Gathered {
  resources: Resource[]
  /** Takes a page. It throws a `ConfigError` at the one that passes the most text. */
  add: (page: Resource[]) => void
  /** Drops what was read, for a list that is read again. */
  startOver: () => void
}

/**
 * Gathers the resources of a type and counts their text.
 *
 * @param most - The most characters they may have.
 */
export const gather = (most: number): Gathered => {
  const resources: Resource[] = []
  let length = 0
  return {
    resources,
    add: (page) => {
      resources.push(...page)
      length += JSON.stringify(page).length
      if (length > most) throw tooLong(page[0]!.type, resources.length, most)
    },
    startOver: () => { [resources.length, length] = [0, 0] },
  }
}
