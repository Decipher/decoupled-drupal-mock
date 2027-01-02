// Writes the config of `init`, and the names of its variables beside it. It decides nothing that they say.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

/**
 * Writes a config.
 *
 * @param path - The file.
 * @param text - What it holds.
 * @param replace - Whether a file that is there may be replaced. Without it, one is an error.
 */
export const writeConfig = (path: string, text: string, replace: boolean): void => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text, { flag: replace ? 'w' : 'wx' })
}

/**
 * Names variables in the `.env.example` beside a config, without a value. A project may have such a file already, so
 * what it holds stays, and only the names it lacks are added.
 *
 * @param config - The file of the config.
 * @param names - The variables.
 * @returns The file, and whether it was written.
 */
export const nameVariables = (config: string, names: string[]): { path: string, written: boolean } => {
  const path = join(dirname(config), '.env.example')
  const there = existsSync(path)
  const text = there ? readFileSync(path, 'utf8') : ''
  const missing = names.filter((name) => !new RegExp(`^\\s*(?:export\\s+)?${name}\\s*=`, 'm').test(text))
  if (there && !missing.length) return { path, written: false }
  const heading = names.length ? '# Read by the snapshot config. Set each in the environment, and keep its value out of the repository.' : '# The snapshot config reads nothing from the environment.'
  writeFileSync(path, `${text}${text && !text.endsWith('\n') ? '\n' : ''}${text ? '\n' : ''}${[heading, ...missing.map((name) => `${name}=`)].join('\n')}\n`)
  return { path, written: true }
}
