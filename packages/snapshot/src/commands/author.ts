// The `author` command: records a preset, and writes to the site to do it.
// It must not start a process or send a request itself.
import { checkAccounts } from '../authoring/sessions.ts'
import type { crawl, CrawlOptions } from '../crawl.ts'
import { AUTHOR_NEEDS } from '../config/index.ts'
import { readJson } from '../config/json.ts'
import { OFF_SETTING, turnsOff } from '../config/profile.ts'
import { ConfigError, GuardError } from '../exit.ts'
import { negotiationOf } from '../negotiation.ts'
import { phantomReader } from '../phantom.ts'
import { BY_NAME, mayBeProduction } from '../production.ts'
import { createIdentities, jsonapiDebug } from '../site/drush.ts'
import type { Drush, DrushSite } from '../site/drush.ts'
import { loadConfig, optionsOf, withLedger } from './shared.ts'
import type { CommandIo, Environment } from './shared.ts'

export interface AuthorIo extends CommandIo {
  /** Makes the function that runs PHP on the config's site. Called only when the config has `drush`. */
  drush: (site: DrushSite) => Drush
  /** Records the site. */
  crawl: typeof crawl
}

/** Refuses rules that would be ignored, as a preset would then hold what its config says to replace. The setting that turns sanitizing off is taken. */
const refuseRules = (given: unknown): void => {
  if (!turnsOff(given) && Object.hasOwn(Object(given) as object, 'sanitize')) throw new ConfigError(`The config has \`sanitize\`, and \`author\` keeps everything it reads. The \`record\` command sanitizes. All that \`author\` takes is ${OFF_SETTING}, which says so.`)
}

/** Printed before anything is asked of the site. */
export const WRITES = '`author` will write to the site. Its write scripts change more than they clean up, as other modules react to a write. Record a copy, and restore its database before you record it again.'

/**
 * Runs `author <config>`.
 *
 * @param path - The config's file.
 * @param env - The environment its references are read from.
 * @param io - Where lines are printed, and what runs drush and the crawl.
 * @param allowProduction - Whether the command line allows writing to a site that may be production.
 */
export const authorCommand = async (path: string, env: Environment, io: AuthorIo, allowProduction: boolean): Promise<void> => {
  const config = loadConfig(path, env, io, refuseRules, AUTHOR_NEEDS)
  if (mayBeProduction(config.baseUrl) && !allowProduction) throw new GuardError(`The site at \`site\` may be production, and \`author\` writes to it. Run it against a copy. ${BY_NAME} To go on, give --allow-production-writes on the command line. No config key allows it.`)
  const { sanitize: _off, ...options } = optionsOf(config, io.stdout) as CrawlOptions
  const scripts = config.writesFile ? readJson(config.writesFile) as CrawlOptions['writes'] : undefined
  checkAccounts(options)
  io.stdout(WRITES)
  const drush = config.drush ? io.drush(config.drush) : undefined
  // The accounts and consumers the preset signs in, created in the Drupal before the crawl so the oracle is real.
  if (config.identities && drush) createIdentities(drush, config.identities)
  const phantomData = drush ? phantomReader(drush) : undefined
  const negotiation = drush ? negotiationOf(drush) : undefined
  // From the fix for SA-CORE-2026-020 JSON:API names what it omits only in debug mode. Without the omissions the build
  // cannot learn what takes a place in a page without being served, so a site that has the parameter must turn it on.
  const debug = drush ? jsonapiDebug(drush) : 'null'
  if (debug === 'false') throw new ConfigError('The site has jsonapi.debug off, so JSON:API names nothing it omits. Set it to true in the site\'s services.yml, rebuild its caches, and record again.')
  const drupal = debug === 'true' ? { ...options.drupal, jsonapiDebug: true as const } : options.drupal
  await withLedger(io, async (setup) => {
    const manifest = await io.crawl({ ...options, drupal, ...(scripts ? { writes: scripts } : {}), ...(phantomData ? { phantomData } : {}), ...(negotiation ? { negotiation } : {}) }, setup)
    io.stdout(`recorded ${manifest.preset} from Drupal ${manifest.drupal.core}: ${Object.keys(manifest.files).length} files`)
  })
}
