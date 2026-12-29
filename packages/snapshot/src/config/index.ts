// Reads the config: its references to the environment, its problems and its old keys.
// It must not send a request or start a process.
import { readFileSync } from 'node:fs'
import type { Dump } from 'decoupled-drupal-mock'
import type { GivenOptions, RecordOptions } from '../record/context.ts'
import { fromEnvironment } from './environment.ts'
import type { SanitizeConfig } from './profile.ts'
import { renamed, withOldKeys } from './renames.ts'
import { validate } from './validate.ts'
import type { Schema } from './validate.ts'

export { fromEnvironment }

/** What only the `author` command takes. Each needs a password, writes to the site or runs drush on it. */
export interface AuthoringConfig {
  /** The accounts and consumers the mock signs in, written to the dump. `author` creates them in the Drupal first. */
  identities?: NonNullable<Dump['identities']>
  /**
   * The accounts of `identities` to read the site as, by name. The build signs each one in with its password and keeps
   * what it may read, which anyone with the dump can read. An account not named here reads everything.
   */
  accountAccess?: string[]
  /**
   * The account Canvas Headless previews as, one of `identities` with a password. The build signs it in, redeems a
   * preview assertion for a token, and records what the content API answers that token: the drafts an editor sees.
   */
  canvasPreview?: { account: string }
  /** A file of write scripts. */
  writesFile?: string
  /** Where the site's drush is: the command, and the directory to run it in. */
  drush?: { bin: string, cwd: string }
}

/** The keys of `AuthoringConfig`, which `record` refuses. The compiler refuses this when one is missing. */
export const AUTHORING_KEYS = Object.keys({ identities: 1, accountAccess: 1, canvasPreview: 1, writesFile: 1, drush: 1 } satisfies Record<keyof AuthoringConfig, 1>)

/** The config as the commands use it: the options of a recording, and what a command turns into them. */
export type Config = Omit<GivenOptions, 'sanitize' | 'drupal'> & { drupal?: Partial<RecordOptions['drupal']> } & AuthoringConfig & { sanitize?: SanitizeConfig, allowProduction?: boolean, allowHttpCredentials?: boolean, oracleFile?: string, composerDir?: string, patched?: boolean, excludeUsers?: string[] }

/** The schema of the config file, which an editor can use too. It is at the root of the package, as far from `dist/config/` as from here. */
export const schema = JSON.parse(readFileSync(new URL('../../schema.json', import.meta.url), 'utf8')) as Schema

/** What `author` takes no config without. `record` learns some of it from the site, and says itself what it cannot. */
export const AUTHOR_NEEDS: Schema = {
  required: ['languages', 'defaultLanguage', 'drupal'],
  properties: { drupal: { required: ['profile'] } },
  anyOf: [{ required: ['composerDir'] }, { properties: { drupal: { required: ['core', 'modules'] } } }],
}

/**
 * Reads a config, in full or not at all.
 *
 * @param value - The config, as parsed from JSON.
 * @param env - The environment its references are read from.
 * @param needs - What a command asks for beyond the schema.
 * @returns The config and a notice for each old key, or every problem found.
 * @throws {ConfigError} When a reference to the environment cannot be read.
 */
export const readConfig = (value: unknown, env: Record<string, string | undefined>, needs: Schema = {}): { config: Config, notices: string[] } | { problems: string[] } => {
  const given = fromEnvironment(value, env)
  const problems = [...validate(given, needs), ...validate(given, schema)]
  if (problems.length) return { problems }
  const valid = given as Record<string, unknown>
  return { config: withOldKeys(valid) as unknown as Config, notices: renamed(valid) }
}
