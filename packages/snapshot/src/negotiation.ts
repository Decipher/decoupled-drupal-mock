import type { Manifest } from 'decoupled-drupal-mock'

/**
 * The PHP that prints the enabled interface detection methods, and the language `language-selected` gives, as JSON.
 * Drupal tries the methods in the order its configuration stores them, which saving the settings sorts by weight.
 */
export const NEGOTIATION_SCRIPT = `$enabled = \\Drupal::config('language.types')->get('negotiation.language_interface.enabled') ?: []; print json_encode(['methods' => array_keys($enabled), 'selected' => \\Drupal::config('language.negotiation')->get('selected_langcode')]);`

/**
 * The methods the site detects the interface language by, in the order it tries them. A site without the language
 * module has none, and the engine then follows the URL alone.
 *
 * @param drush - Runs a PHP script on the site and returns what it prints.
 * @returns The negotiation for the manifest, or nothing when the site enables no method.
 */
export const negotiationOf = (drush: (script: string, task: string) => string): Manifest['negotiation'] => {
  const { methods, selected } = JSON.parse(drush(NEGOTIATION_SCRIPT, 'reading how the site detects its language')) as { methods: string[], selected?: string | null }
  if (!methods.length) return undefined
  // `site_default` names no language, so Drupal passes over the method, as the engine does without one.
  return { interface: methods, ...(selected && selected !== 'site_default' ? { selected } : {}) }
}
