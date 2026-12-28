// The `record` command: records a site and only reads it.
// Nothing it imports, directly or through another module, may sign an account in, write to the site or run drush.
import { UNSANITIZED } from '../args.ts'
import { AUTHORING_KEYS } from '../config/index.ts'
import { ConfigError } from '../exit.ts'
import { createContext } from '../record/context.ts'
import { recordSite } from '../record/index.ts'
import { finish } from '../record/manifest.ts'
import { askedAs } from '../record/requests.ts'
import { totalsOf } from '../site/ledger.ts'
import { loadConfig, optionsOf, withLedger } from './shared.ts'
import type { CommandIo, Environment } from './shared.ts'

const AUTHOR = 'The `author` command does that. `record` only reads the site.'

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
 * Runs `record <config>`.
 *
 * @param path - The config's file.
 * @param env - The environment its references are read from.
 * @param io - Where lines are printed.
 */
export const recordCommand = async (path: string, env: Environment, io: CommandIo): Promise<void> => {
  io.stdout(UNSANITIZED)
  const config = loadConfig(path, env, io, refuseAuthoring)
  const options = optionsOf(config, io.stdout)
  refuseAccounts(options.oracle)
  await withLedger(io, async (setup) => {
    const context = await createContext(options, { ...setup, mode: 'read-only' })
    await recordSite(context)
    const manifest = finish(context)
    io.stdout(`recorded ${manifest.preset} from Drupal ${manifest.drupal.core}: ${Object.keys(manifest.files).length} files`)
  }, (entries) => {
    // The client refuses every other request that is not a read, so what is left is for the token.
    const { reads, others } = totalsOf(entries)
    return [`GET and HEAD requests: ${reads}. Token requests: ${others}.`]
  })
}
