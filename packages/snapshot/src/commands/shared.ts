// What both commands do with a config: read it, and turn its files into the options of a recording.
// It must not send a request or write a file, and must not import what writes to the site.
import { readFileSync } from 'node:fs'
import type { Resource } from 'decoupled-drupal-mock'
import { composerPatches, drupalModules } from '../composer.ts'
import type { ComposerJson } from '../composer.ts'
import { readConfig } from '../config/index.ts'
import type { Config } from '../config/index.ts'
import type { Schema } from '../config/validate.ts'
import { readJson } from '../config/json.ts'
import { checkValues } from '../config/values.ts'
import { ConfigError } from '../exit.ts'
import type { ClientSetup, GivenOptions, RecordOptions } from '../record/context.ts'
import type { Progress } from '../record/progress.ts'
import type { SiteClient } from '../site/client.ts'
import { tableOf } from '../site/ledger.ts'

/** What a command needs from outside, so a test can replace it. */
export interface CommandIo {
  /** Prints one line to standard output. */
  stdout: (line: string) => void
  /** Prints one line to standard error. */
  stderr: (line: string) => void
  /** Waits between requests. A test gives its own, so it need not wait. */
  sleep?: ClientSetup['sleep'] | undefined
  /** Prints how far a recording is. A caller without it gets the other lines alone. */
  progress?: Progress | undefined
}

export type Environment = Record<string, string | undefined>

/**
 * Reads the config a command is given.
 *
 * @param path - The config's file.
 * @param env - The environment its references are read from.
 * @param io - Where the notices of its old keys are printed.
 * @param check - Looks at the config as it is written, before its references are read.
 * @param needs - What the command asks for beyond the schema.
 * @throws {ConfigError} When it cannot be read, or has a problem.
 */
export const loadConfig = (path: string, env: Environment, io: CommandIo, check?: (given: unknown) => void, needs?: Schema): Config => {
  const given = readJson(path)
  check?.(given)
  const read = readConfig(given, env, needs)
  if ('problems' in read) throw new ConfigError([`${path} has ${read.problems.length === 1 ? 'a problem' : `${read.problems.length} problems`}:`, ...read.problems.map((problem) => `  ${problem}`)].join('\n'))
  checkValues(read.config)
  for (const notice of read.notices) io.stdout(notice)
  return read.config
}

/** The install profile of a config that names none, and the version of a module that is known by name alone. No visitor can read either. */
export const UNKNOWN = 'unknown'

/** The versions a config states by hand, which the mock cannot do without. */
const statedIn = ({ core, modules }: Partial<RecordOptions['drupal']>): Pick<RecordOptions['drupal'], 'core' | 'modules'> => {
  if (core !== undefined && modules) return { core, modules }
  const lacks = [...(core === undefined ? ['`drupal.core`'] : []), ...(modules ? [] : ['`drupal.modules`'])].join(' or ')
  throw new ConfigError([
    `The config has no ${lacks}, and no visitor can read what a site runs. Add \`composerDir\`, the directory with the composer.json and composer.lock of the site. Or add both by hand:`,
    '  "drupal": { "core": "11.5.1", "modules": { "decoupled_router": "2.0.6" } }',
    'The mock goes by `core` to say what it leaves out of a list, as Drupal releases differ in that. `modules` is each contributed module and its version, and can be empty. The mock names the router\'s address at its start when `decoupled_router` is there.',
  ].join('\n'))
}

/** What the site really runs, from its own lock file, so a preset cannot misstate it. Patches are applied by composer. */
export const drupalOf = ({ drupal: given, composerDir, patched }: Pick<Config, 'drupal' | 'composerDir' | 'patched'>): RecordOptions['drupal'] => {
  const drupal = { ...given, profile: given?.profile ?? UNKNOWN }
  if (!composerDir) {
    if (patched) throw new ConfigError('`patched` reads the patches from composer: set `composerDir` too.')
    return { ...drupal, ...statedIn(drupal) }
  }
  const { packages } = readJson(`${composerDir}/composer.lock`) as { packages: Array<{ name: string, version: string }> }
  const json = readJson(`${composerDir}/composer.json`) as ComposerJson
  // The point of reading the lock is that the version is not stated by hand, so a lock without core stops the build.
  const core = packages.find((item) => item.name === 'drupal/core' || item.name === 'drupal/core-recommended')?.version
  if (!core) throw new ConfigError(`${composerDir}/composer.lock names no drupal/core: the build will not state the core version by hand.`)
  return { ...drupal, core, modules: drupalModules(packages), ...(patched ? { patches: composerPatches(composerDir, json) } : {}) }
}

/**
 * The options of a recording, from a config and the files it names.
 *
 * @param config - The config.
 * @param log - Takes the lines of the recording.
 */
export const optionsOf = (config: Config, log: (line: string) => void): GivenOptions => {
  const oracle = config.oracleFile ? readFileSync(config.oracleFile, 'utf8').split('\n').map((line) => line.trim()).filter((line) => line && !line.startsWith('#')) : undefined
  // The build's own user, which the site has only because the build crawls as it.
  const excludeUsers = new Set(config.excludeUsers || [])
  const exclude = excludeUsers.size
    ? (resource: Resource): boolean => resource.type === 'user--user' && excludeUsers.has(String((resource.attributes as { name?: string } | undefined)?.name))
    : undefined
  return { ...config, drupal: drupalOf(config), log, ...(oracle ? { oracle } : {}), ...(exclude ? { exclude } : {}) }
}

/**
 * Runs a recording, and prints what it sent however it ends.
 *
 * @param io - Where the counts go, and what the client waits with.
 * @param run - The recording, given what its client is to be made with.
 * @param summary - Gives the lines printed after the table.
 * @returns What the recording gives.
 */
export const withLedger = async <T>(io: CommandIo, run: (setup: Omit<ClientSetup, 'mode'>) => Promise<T>, summary: (client: SiteClient) => string[] = () => []): Promise<T> => {
  let client: SiteClient | undefined
  try {
    return await run({ sleep: io.sleep, started: (made) => { client = made } })
  } finally {
    const entries = client?.ledger() ?? []
    if (client && entries.length) for (const line of [...tableOf(entries), ...summary(client)]) io.stdout(line)
  }
}
