// Reads a JSON file a config names, or the config itself.
import { readFileSync } from 'node:fs'
import { ConfigError } from '../exit.ts'

/**
 * Reads a JSON file.
 *
 * @param path - The file.
 * @returns What it holds.
 * @throws {ConfigError} When it is not JSON. The message says where, and leaves out the text there, as it may be a secret.
 */
export const readJson = (path: string): unknown => {
  const text = readFileSync(path, 'utf8')
  try {
    return JSON.parse(text) as unknown
  } catch (err) {
    const where = /\(line \d+ column \d+\)/.exec((err as Error).message)?.[0]
    throw new ConfigError(`${path} is not valid JSON${where ? ` ${where}` : ''}.`)
  }
}
