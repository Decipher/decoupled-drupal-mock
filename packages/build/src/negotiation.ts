import type { Manifest } from 'decoupled-drupal-mock'

/** The PHP that prints the enabled interface detection methods, lightest weight first, as a JSON list. */
export const NEGOTIATION_SCRIPT = `$enabled = \\Drupal::config('language.types')->get('negotiation.language_interface.enabled') ?: []; asort($enabled); print json_encode(array_keys($enabled));`

/**
 * The methods the site detects the interface language by, in the order it tries them. A site without the language
 * module has none, and the engine then follows the URL alone.
 *
 * @param drush - Runs a PHP script on the site and returns what it prints.
 * @returns The negotiation for the manifest, or nothing when the site enables no method.
 */
export const negotiationOf = (drush: (script: string) => string): Manifest['negotiation'] => {
  const methods = JSON.parse(drush(NEGOTIATION_SCRIPT)) as string[]
  return methods.length ? { interface: methods } : undefined
}
