// The name and the version of this package, from its own package.json, and how its commands are typed. It reads nothing else.
import { readFileSync } from 'node:fs'

const NUMBER = '(?:0|[1-9]\\d*)'
const LABEL = `(?:${NUMBER}|\\d*[a-zA-Z-][0-9a-zA-Z-]*)`
const VERSION = new RegExp(`^${NUMBER}\\.${NUMBER}\\.${NUMBER}(?:-${LABEL}(?:\\.${LABEL})*)?(?:\\+[0-9a-zA-Z-]+(?:\\.[0-9a-zA-Z-]+)*)?$`)

/** The longest version npm takes. */
const LONGEST = 256

/**
 * Whether a value is a version that npm takes, and takes with a `^` before it. The range of one ends at the next number,
 * so each of its three numbers has to be below the highest that npm reads.
 */
export const isVersion = (given: unknown): given is string => typeof given === 'string' && given.length <= LONGEST && VERSION.test(given)
  && given.split(/[-+]/)[0]!.split('.').every((number) => Number(number) < Number.MAX_SAFE_INTEGER)

/** The name and the version of this package. */
export const tool = (): { name: string, version: string } => {
  const { name, version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { name: string, version: string }
  return { name, version }
}

/**
 * The range of engines for a snapshot that this package packs: its own version or a later one. The two are released
 * together, and an older engine ignores the keys it does not know, such as a limit. It would serve part of a list as the
 * whole. The range of this package's own peer could be loosened by hand, so it is not used.
 *
 * @param given - The name and the version of this package.
 */
export const engineRange = (given = tool()): string => `^${given.version}`

/** The version of this package. */
export const version = (): string => tool().version

/**
 * A command as somebody types it, for a message that says what to run. A prerelease is published under a tag of its
 * own, as `alpha` in `1.0.0-alpha.7`, and `npx` runs another version without it.
 *
 * @param words - The command of this tool and what it is given.
 * @param given - The name and the version of this package.
 */
export const commandLine = (words: string, given = tool()): string => {
  const tag = /-([a-z]+)/.exec(given.version)?.[1]
  return `npx ${given.name}${tag ? `@${tag}` : ''} ${words}`
}
