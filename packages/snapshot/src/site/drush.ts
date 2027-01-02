// Runs drush on the site. This is the only module in the package that starts another process.
// It must not send HTTP requests or write the dump.
import { execFileSync } from 'node:child_process'
import type { Identities } from 'decoupled-drupal-mock'
import { accountScript, consumerScript } from '../accounts.ts'
import { SiteError } from './errors.ts'

/**
 * Where a site's drush is: the command, and the directory to run it in. `uri` is the address of the site, by which drush
 * chooses one of a multisite. Without it drush takes the default one, or what its own configuration names.
 */
export interface DrushSite { bin: string, cwd: string, uri?: string }

/**
 * Runs a PHP script on the site and returns the last line it prints. `task` says what the script does, for the error when
 * it fails. The script itself may hold a password, so no error does.
 */
export type Drush = (script: string, task: string) => string

/** The PHP that prints whether `jsonapi.debug` is on, or null for a site without the parameter. */
export const DEBUG_SCRIPT = `$c = \\Drupal::getContainer(); print $c->hasParameter('jsonapi.debug') ? json_encode((bool) $c->getParameter('jsonapi.debug')) : 'null';`

/** What Drush 15 prints in place of running anything, as its command is now `dr`. */
const RENAMED = /^Instead of calling drush, call dr\b/m

/** A step of a PHP stack trace, to the end of its line. The first follows the message on the same line. */
const TRACE = /\s*#\d+ (?:\/|[A-Za-z]:\\|\[internal function\]|\{main\}).*/g

/** Fails with a clear message when what drush printed is Drush 15's notice. */
const refuseDrush15 = (printed: string): void => {
  if (RENAMED.test(printed)) throw new SiteError('The site has Drush 15, which this tool does not support yet. Require drush/drush:^13 in the site, and record again.')
}

/** How a process that failed ended: its exit status, the signal that stopped it, or why it never ran. */
const endOf = ({ status, signal, code }: { status?: number | null, signal?: string | null, code?: string }): string => {
  if (typeof status === 'number') return `exit status ${status}`
  return signal ?? code ?? 'it did not start'
}

/**
 * Makes the function that runs PHP on a site, through `drush php-eval`.
 *
 * @param site - Where the site's drush is.
 * @returns The function. When drush fails it throws with the task, how drush ended and its standard error. On Drush 15 it
 *   names the version to require.
 */
export const drushRunner = (site: DrushSite): Drush => (script, task) => {
  let printed: string
  try {
    printed = execFileSync(site.bin, [...(site.uri ? [`--uri=${site.uri}`] : []), 'php-eval', script], { cwd: site.cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  } catch (err) {
    const failure = err as { stderr?: string, stdout?: string, status?: number | null, signal?: string | null, code?: string }
    refuseDrush15(`${failure.stderr || ''}\n${failure.stdout || ''}`)
    // Node's own message holds the whole command, and so the script. Drush may print the script back, and PHP's stack
    // trace quotes what each function was given, such as a password.
    const said = (failure.stderr || '').replaceAll(script, '<script>').replace(TRACE, '').trim().slice(-1500)
    throw new SiteError(`drush failed while ${task} (${endOf(failure)}).${said ? `\n${said}` : ''}`)
  }
  refuseDrush15(printed)
  return printed.split('\n').pop() || ''
}

/**
 * Creates the accounts and consumers the preset signs in. This writes to the site.
 *
 * @param drush - Runs a PHP script on the site.
 * @param identities - The accounts and consumers.
 */
export const createIdentities = (drush: Drush, identities: Identities): void => {
  // An account the site has already, as the preset signs it in, is left as it is.
  for (const account of identities.accounts) drush(accountScript(account), `creating the account ${account.name}`)
  for (const consumer of identities.consumers) drush(consumerScript(consumer), `creating the consumer ${consumer.clientId}`)
}

/**
 * Reads whether the site has `jsonapi.debug` on.
 *
 * @param drush - Runs a PHP script on the site.
 * @returns What the site prints: `true`, `false`, or `null` for a site without the parameter.
 */
export const jsonapiDebug = (drush: Drush): string => drush(DEBUG_SCRIPT, 'reading jsonapi.debug')
