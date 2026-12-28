// Runs drush on the site. This is the only module in the package that starts another process.
// It must not send HTTP requests or write the dump.
import { execFileSync } from 'node:child_process'
import type { Identities } from 'decoupled-drupal-mock'
import { accountScript, consumerScript } from '../accounts.ts'

/** Where a site's drush is: the command, and the directory to run it in. */
export interface DrushSite { bin: string, cwd: string }

/** Runs a PHP script on the site and returns the last line it prints. */
export type Drush = (script: string) => string

/** The PHP that prints whether `jsonapi.debug` is on, or null for a site without the parameter. */
export const DEBUG_SCRIPT = `$c = \\Drupal::getContainer(); print $c->hasParameter('jsonapi.debug') ? json_encode((bool) $c->getParameter('jsonapi.debug')) : 'null';`

/**
 * Makes the function that runs PHP on a site, through `drush php-eval`.
 *
 * @param site - Where the site's drush is.
 * @returns The function. It throws with what drush printed when drush fails.
 */
export const drushRunner = (site: DrushSite): Drush => (script) => {
  try {
    return execFileSync(site.bin, ['php-eval', script], { cwd: site.cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim().split('\n').pop() || ''
  } catch (err) {
    const failure = err as { stderr?: string, stdout?: string }
    throw new Error(`drush php-eval failed:\n${(failure.stderr || '').slice(-1500)}\n${(failure.stdout || '').slice(-500)}\nscript: ${script.slice(0, 400)}`)
  }
}

/**
 * Creates the accounts and consumers the preset signs in. This writes to the site.
 *
 * @param drush - Runs a PHP script on the site.
 * @param identities - The accounts and consumers.
 */
export const createIdentities = (drush: Drush, identities: Identities): void => {
  // An account the site has already, as the preset signs it in, is left as it is.
  for (const account of identities.accounts) drush(accountScript(account))
  for (const consumer of identities.consumers) drush(consumerScript(consumer))
}

/**
 * Reads whether the site has `jsonapi.debug` on.
 *
 * @param drush - Runs a PHP script on the site.
 * @returns What the site prints: `true`, `false`, or `null` for a site without the parameter.
 */
export const jsonapiDebug = (drush: Drush): string => drush(DEBUG_SCRIPT)
