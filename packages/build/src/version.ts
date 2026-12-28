// The version of this package, from its own package.json. It reads nothing else.
import { readFileSync } from 'node:fs'

/** The version of this package. */
export const version = (): string => (JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }).version
