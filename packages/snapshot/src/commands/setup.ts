// The `setup` command: creates the client a snapshot is read with, or prints the script that does.
// It must not start a process or send a request itself, and `record` must not reach it.
import { UsageError } from '../args.ts'
import type { Options } from '../args.ts'
import { BY_NAME, mayBeProduction } from '../production.ts'
import { setupScript, uriOf } from '../read-client.ts'
import type { SetUp } from '../read-client.ts'
import { runOnSite, targetOf } from './setup-shared.ts'
import type { SetupIo, Target } from './setup-shared.ts'
import { commandLine } from '../version.ts'
import type { Environment } from './shared.ts'

/** The role of `--role`, as Drupal's standard profile names it. */
const ROLE = 'administrator'

/** The two steps to a key pair. The drush command writes the files, and does not tell the site where they are. */
const KEYS = ['Make one with `drush simple-oauth:generate-keys <a directory outside the docroot>`,', 'and save the paths of both files at /admin/config/people/simple_oauth.'] as const

/** The script as a file an operator can save and run, with how to do that. The site is not asked anything. */
const printed = (script: string, { baseUrl, clientId, scope }: Target): string => `<?php

// Creates the client a snapshot is read with: an OAuth scope and a consumer. It changes nothing else.
//
// Read it, save it on the site's host as snapshot-setup.php, and run it in the Composer project of the site:
//
//   vendor/bin/drush --uri='${uriOf(baseUrl).replaceAll("'", '%27')}' php:script ./snapshot-setup.php
//
// It prints one line of JSON. \`secret\` is there once, as the site keeps only a hash of it.
// \`warning\` is there when the account is user 1. When \`keys\` is false, the site has no key pair to sign a token with.
// ${KEYS[0]}
// ${KEYS[1]}
//
// To undo it by hand, delete the consumer ${clientId} at /admin/config/services/consumer, and then the scope ${scope} at
// /admin/config/people/simple_oauth/oauth2_scope/dynamic.

${script}`

/**
 * Runs `setup [config]`.
 *
 * @param path - The config's file.
 * @param env - The environment its references are read from.
 * @param io - Where lines are printed, and what runs drush.
 * @param options - The options of the command line.
 * @throws {UsageError} When no account is named. The lowest one with the role is often user 1, so none is picked.
 */
export const setupCommand = (path: string, env: Environment, io: SetupIo, options: Options): void => {
  const user = options.get('--user')
  if (!user) throw new UsageError('`setup` needs --user=<name>, the account the client reads as. It will not choose one for you, as it could be user 1, whom Drupal lets do anything by default. Name another account, one made for this.')
  const target = targetOf(path, env)
  const script = setupScript(target, { role: options.get('--role') ?? ROLE, user })
  if (options.has('--print')) {
    if (mayBeProduction(target.baseUrl)) io.stderr(`The site at \`site\` may be production. A copy is the better place for this client. ${BY_NAME}`)
    io.stdout(printed(script, target))
    return
  }
  const { created, account, keys, secret, warning } = runOnSite<SetUp>('setup', target, options, io, script)
  if (warning) io.stderr(warning)
  for (const thing of created) io.stdout(`Created ${thing}.`)
  if (!created.length) io.stdout(`The site has the client ${target.clientId} already, acting as the account ${account}. Nothing was changed.`)
  if (!keys) io.stdout(`The site has no key pair, so it cannot give a token yet. ${KEYS.join(' ')}`)
  if (!target.configured) io.stdout(`Name the client in the config's \`access\`: clientId ${target.clientId}, scope ${target.scope}.`)
  if (secret) for (const line of ['The secret of the client is on the next line. It is shown once, as the site keeps only a hash of it.', secret]) io.stdout(line)
  else io.stdout(`Its secret is not shown again. For a new one, run \`${commandLine('teardown')}\` and then \`${commandLine('setup')}\`. Give both the same config and --site-dir as now. --user and --role are for \`setup\` only.`)
}
