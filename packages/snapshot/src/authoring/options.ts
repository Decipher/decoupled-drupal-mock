/**
 * What a build takes beyond a recording that only reads: the accounts it signs in, and what it does as them. Each of
 * these needs a password or writes to the site. The ones a config names are described there.
 */

import type { WriteScript } from 'decoupled-drupal-mock/recorded-writes'
import type { AuthoringConfig } from '../config/index.ts'

export interface AuthoringOptions extends Pick<AuthoringConfig, 'identities' | 'accountAccess' | 'canvasPreview'> {
  /** Write and sign-in scripts, run against the Drupal as their accounts and recorded for the engine's replay. */
  writes?: WriteScript[]
}
