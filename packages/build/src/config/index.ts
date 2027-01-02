// Reads the config: its references to the environment, its problems and its old keys.
// It must not send a request or start a process.
import { readFileSync } from 'node:fs'
import type { CrawlOptions } from '../crawl.ts'
import type { DrushSite } from '../site/drush.ts'
import { fromEnvironment } from './environment.ts'
import { renamed, withOldKeys } from './renames.ts'
import { validate } from './validate.ts'
import type { Schema } from './validate.ts'

export { fromEnvironment }

/** The config as the command uses it: the crawl options, and what the command turns into them. */
export type Config = CrawlOptions & { oracleFile?: string, writesFile?: string, composerDir?: string, patched?: boolean, drush?: DrushSite, excludeUsers?: string[] }

/** The schema of the config file, which an editor can use too. */
export const schema = JSON.parse(readFileSync(new URL('./schema.json', import.meta.url), 'utf8')) as Schema

/**
 * Reads a config, in full or not at all.
 *
 * @param value - The config, as parsed from JSON.
 * @param env - The environment its references are read from.
 * @returns The config and a notice for each old key, or every problem found.
 * @throws {Error} When a reference to the environment cannot be read.
 */
export const readConfig = (value: unknown, env: Record<string, string | undefined>): { config: Config, notices: string[] } | { problems: string[] } => {
  const given = fromEnvironment(value, env)
  const problems = validate(given, schema)
  if (problems.length) return { problems }
  const valid = given as Record<string, unknown>
  return { config: withOldKeys(valid) as unknown as Config, notices: renamed(valid) }
}
