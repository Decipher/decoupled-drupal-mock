// The name and the version of this package, from its own package.json, and how its commands are typed. It reads nothing else.
import { readFileSync } from 'node:fs'

const manifest = () => JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { name: string, version: string, peerDependencies: Record<string, string> }

/** The name and the version of this package. */
export const tool = (): { name: string, version: string } => {
  const { name, version } = manifest()
  return { name, version }
}

/** The range of engines that read the format this package writes, which is the one of its own peer. */
export const engineRange = (): string => manifest().peerDependencies['decoupled-drupal-mock']!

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
