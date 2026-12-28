// The `record` command: records a site and only reads it.
// Nothing it imports, directly or through another module, may sign an account in, write to the site or run drush.
import { UNSANITIZED } from '../args.ts'
import { AUTHORING_KEYS } from '../config/index.ts'
import type { Config } from '../config/index.ts'
import { ConfigError, GuardError } from '../exit.ts'
import { BY_NAME, DEFAULT_DELAY_MS, mayBeProduction } from '../production.ts'
import { createContext } from '../record/context.ts'
import { recordSite } from '../record/index.ts'
import { finish } from '../record/manifest.ts'
import { checkToken, readMore } from '../record/reader.ts'
import { askedAs } from '../record/requests.ts'
import { totalsOf } from '../site/ledger.ts'
import { loadConfig, optionsOf, withLedger } from './shared.ts'
import type { CommandIo, Environment } from './shared.ts'

const AUTHOR = 'The `author` command does that. `record` only reads the site.'

/** Printed until there is a report to hold it. */
const NOTHING_ADDED = 'The administrator read added nothing: the token reads the same resources and fields as a visitor. Check its scope on the site, and the roles of its user.'

/** Refuses a config with a key of the `author` command, before its references are read, as a reader may not have them. */
const refuseAuthoring = (given: unknown): void => {
  const found = AUTHORING_KEYS.filter((key) => Object.hasOwn(Object(given) as object, key)).map((key) => `\`${key}\``)
  if (found.length) throw new ConfigError(`The config has ${found.join(', ')}, which ${found.length > 1 ? 'are' : 'is'} for signing accounts in, running drush or writing to the site. ${AUTHOR}`)
}

/** Refuses a request that names an account, which the recording would only come to at its end. */
const refuseAccounts = (requests: string[] | undefined): void => {
  const name = requests?.map((line) => askedAs(line)[0]).find(Boolean)
  if (name) throw new ConfigError(`The requests file asks as ${name}, which takes a sign-in. ${AUTHOR}`)
}

/**
 * Decides how a site that may be production is read.
 *
 * @param config - The config.
 * @param io - Where the warning goes.
 * @returns The config, with the delay such a site is read with.
 * @throws {GuardError} When it would be read as an administrator, and the config does not allow that.
 */
const guardProduction = (config: Config, io: CommandIo): Config => {
  if (!mayBeProduction(config.baseUrl)) return config
  if (config.auth) {
    if (config.allowProduction) return config
    throw new GuardError(`The site at \`baseUrl\` may be production, and this would read it as an administrator. Record a copy. ${BY_NAME} To go on, set \`"allowProduction": true\` in the config.`)
  }
  const delayMs = config.politeness?.delayMs ?? DEFAULT_DELAY_MS
  io.stderr(`The site at \`baseUrl\` may be production. It is read with a wait of ${delayMs} ms between requests, which \`politeness.delayMs\` sets. ${BY_NAME}`)
  return { ...config, politeness: { delayMs } }
}

/**
 * Runs `record <config>`. A config without `access` is read as a visitor, and no credentials are sent. One with it is
 * read as an administrator, then again as a visitor.
 *
 * @param path - The config's file.
 * @param env - The environment its references are read from.
 * @param io - Where lines are printed.
 */
export const recordCommand = async (path: string, env: Environment, io: CommandIo): Promise<void> => {
  io.stdout(UNSANITIZED)
  const config = guardProduction(loadConfig(path, env, io, refuseAuthoring), io)
  const options = optionsOf(config, io.stdout)
  refuseAccounts(options.oracle)
  await withLedger(io, async (setup) => {
    const context = await createContext(options, { ...setup, mode: 'read-only' })
    if (context.hasToken) await checkToken(context)
    await recordSite(context)
    const manifest = finish(context)
    io.stdout(`recorded ${manifest.preset} from Drupal ${manifest.drupal.core}: ${Object.keys(manifest.files).length} files`)
    if (context.hasToken && !readMore(context)) io.stdout(NOTHING_ADDED)
  }, (entries) => {
    // The client refuses every other request that is not a read, so what is left is for the token.
    const { reads, others } = totalsOf(entries)
    return [`GET and HEAD requests: ${reads}. Token requests: ${others}.`]
  })
}
