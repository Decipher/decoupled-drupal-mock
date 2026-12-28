/**
 * What a build takes beyond a recording that only reads: the accounts it signs in, and what it does as them. Each of
 * these needs a password or writes to the site.
 */

import type { Dump } from 'decoupled-drupal-mock'
import type { WriteScript } from 'decoupled-drupal-mock/recorded-writes'

export interface AuthoringOptions {
  /** The accounts and consumers the mock signs in, written to the dump. The CLI creates them in the Drupal first. */
  identities?: NonNullable<Dump['identities']>
  /**
   * The accounts of `identities` to read the site as, by name. The build signs each one in with its password and keeps
   * what it may read, which anyone with the dump can read. An account not named here reads everything.
   */
  accountAccess?: string[]
  /** Write and sign-in scripts, run against the Drupal as their accounts and recorded for the engine's replay. */
  writes?: WriteScript[]
  /**
   * The account Canvas Headless previews as, one of `identities` with a password. The build signs it in, redeems a
   * preview assertion for a token, and records what the content API answers that token: the drafts an editor sees.
   */
  canvasPreview?: { account: string }
}
