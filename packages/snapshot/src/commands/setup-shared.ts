// What `setup` and `teardown` share: the names of the client from the config, the site's drush, and its refusals.
// It must not start a process or send a request itself.
import { join, resolve } from 'node:path'
import { UsageError } from '../args.ts'
import type { Options } from '../args.ts'
import { fromEnvironment } from '../config/index.ts'
import { readJson } from '../config/json.ts'
import { twoNames } from '../config/validate.ts'
import { checkValues } from '../config/values.ts'
import { ConfigError, GuardError } from '../exit.ts'
import { BY_NAME, mayBeProduction } from '../production.ts'
import { uriOf } from '../read-client.ts'
import type { ReadClient, Refusal } from '../read-client.ts'
import type { Drush, DrushSite } from '../site/drush.ts'
import { SiteError } from '../site/errors.ts'
import { commandLine } from '../version.ts'
import type { CommandIo, Environment } from './shared.ts'

export interface SetupIo extends CommandIo {
  /** Makes the function that runs PHP on a site. */
  drush: (site: DrushSite) => Drush
}

/** The config's part in the client, and whether the config has its names. */
export interface Target extends ReadClient { configured: boolean }

/** The client id and the scope of a config that names none. */
const NAME = 'snapshot'

/**
 * Reads the few keys of a config that the client is made from. The rest is left alone, as the secret it refers to is not
 * known before `setup` has run.
 *
 * @param path - The config's file.
 * @param env - The environment its references are read from.
 * @throws {ConfigError} When one of the keys cannot be used.
 */
export const targetOf = (path: string, env: Environment): Target => {
  const given = Object(readJson(path)) as Record<string, unknown>
  const access = Object(given.access ?? given.auth) as Record<string, unknown>
  const named = typeof given.site === 'string'
  if (named && Object.hasOwn(given, 'baseUrl')) throw new ConfigError(twoNames('', ['site', 'baseUrl']))
  const { baseUrl, clientId = NAME, scope = NAME } = fromEnvironment({ baseUrl: named ? given.site : given.baseUrl, clientId: access.clientId, scope: access.scope }, env)
  if (typeof baseUrl !== 'string') throw new ConfigError(`${path} has no address of the site. Give it as \`site\`, a string.`)
  checkValues({ baseUrl, languages: {} })
  for (const [key, value] of Object.entries({ clientId, scope })) {
    if (typeof value !== 'string' || !/^[\w.:-]{1,64}$/.test(value)) throw new ConfigError(`\`access.${key}\` must be up to 64 letters, digits and the characters . : _ - for this command.`)
  }
  return { baseUrl, clientId: clientId as string, scope: scope as string, configured: access.clientId !== undefined }
}

/**
 * Runs a script on the site and gives what it printed.
 *
 * @param command - The command that asks.
 * @param target - The site and the client.
 * @param options - The options of the command line.
 * @param io - Where lines are printed, and what runs drush.
 * @param script - The PHP.
 * @throws {GuardError} When the site may be production, when drush does not run the site at `baseUrl`, or when the script
 *   would touch what `setup` did not create.
 */
export const runOnSite = <T>(command: 'setup' | 'teardown', target: Target, options: Options, io: SetupIo, script: string): T => {
  if (mayBeProduction(target.baseUrl)) throw new GuardError(`The site at \`site\` may be production, and \`${command}\` writes to it. Run it on a copy. ${BY_NAME} No option allows it. \`${commandLine('setup --print --user=<name>')}\` shows the script and what to remove by hand.`)
  const dir = options.get('--site-dir')
  if (!dir) throw new UsageError(`\`${command}\` needs --site-dir=<dir>, the Composer project of the site.`)
  const cwd = resolve(dir)
  io.stdout(`\`${command}\` writes to the Drupal in ${cwd}, which the config says is ${target.baseUrl}.`)
  const answer = JSON.parse(io.drush({ bin: join(cwd, 'vendor/bin/drush'), cwd, uri: uriOf(target.baseUrl) })(script, command === 'setup' ? 'creating the read client' : 'removing the read client')) as T | Refusal
  if (!answer || typeof answer !== 'object') throw new SiteError('The script printed no answer, so what it did is not known. Run the command again: it changes nothing that is done already.')
  if (!('refused' in answer)) return answer
  throw new { mistake: ConfigError, site: SiteError, guard: GuardError }[answer.refused](answer.message)
}
