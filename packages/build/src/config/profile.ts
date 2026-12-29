// The setting that turns sanitizing off. It takes two keys, so that nobody does it by a slip or in one word.
// It must not print, or read anything but the config it is given.
import { ConfigError } from '../exit.ts'
import type { SanitizeRules } from '../sanitize/policy.ts'

/** What a config has under `sanitize`: rules, or the two keys that turn it off. */
export type SanitizeConfig = SanitizeRules & { profile?: 'off', acknowledge?: 'unsanitized' }

/** The whole setting, as a message gives it. */
export const OFF_SETTING = '"sanitize": { "profile": "off", "acknowledge": "unsanitized" }'

const OFF_KEYS = ['profile', 'acknowledge']

/**
 * Whether a config turns sanitizing off. It is asked of the config as it is written, before it is checked.
 *
 * @param given - The config, as parsed from JSON.
 * @throws {ConfigError} When it does so in one word, by half of the setting, or beside rules that would be ignored.
 */
export const turnsOff = (given: unknown): boolean => {
  const { sanitize } = Object(given) as { sanitize?: unknown }
  if (sanitize === false) throw new ConfigError(`\`"sanitize": false\` does not turn sanitizing off, as the snapshot would be a full copy of what the reader can read. If that is what you want, set ${OFF_SETTING}.`)
  const keys = Object.keys(Object(sanitize) as object)
  if (!keys.some((key) => OFF_KEYS.includes(key))) return false
  const { profile, acknowledge } = sanitize as SanitizeConfig
  if (profile !== 'off' || acknowledge !== 'unsanitized' || keys.length > OFF_KEYS.length) throw new ConfigError(`Sanitizing is turned off by both of its keys, written out and with no rule beside them: ${OFF_SETTING}.`)
  return true
}
