// The name and the version of this package, from its own package.json. It reads nothing else.
import { readFileSync } from 'node:fs'

/** The name and the version of this package. */
export const tool = (): { name: string, version: string } => {
  const { name, version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { name: string, version: string }
  return { name, version }
}

/** The version of this package. */
export const version = (): string => tool().version
