// Checks the values of a config that its schema cannot, before a request is made of them.
// No message holds a value, as each may hold a secret.
import { ConfigError } from '../exit.ts'
import type { RecordOptions } from '../record/context.ts'

/** Refuses an address that no request can be sent to. */
const checkAddress = (key: string, value: string): void => {
  const url = URL.canParse(value) ? new URL(value) : undefined
  if (!url || !/^https?:$/.test(url.protocol)) throw new ConfigError(`\`${key}\` must be a full address, such as https://staging.example.org.`)
  // Node refuses to send to one, and its error prints the password.
  if (url.username || url.password) throw new ConfigError(`\`${key}\` holds a user name or a password, which this tool cannot send. Take them out of the address.`)
}

/**
 * Checks the addresses, the token and the politeness of a config.
 *
 * @param config - A valid config.
 * @throws {ConfigError} When one cannot be used.
 */
export const checkValues = ({ baseUrl, auth, politeness }: Pick<RecordOptions, 'baseUrl' | 'auth' | 'politeness'>): void => {
  checkAddress('baseUrl', baseUrl)
  const { userAgent } = politeness ?? {}
  if (userAgent !== undefined && !/^[\x21-\x7e](?:[\x20-\x7e]*[\x21-\x7e])?$/.test(userAgent)) throw new ConfigError('`politeness.userAgent` is empty, or holds a character no header may have.')
  if (!auth) return
  if ('tokenUrl' in auth) checkAddress('access.tokenUrl', auth.tokenUrl)
  // Node's error for a header it cannot send prints the header.
  else if (!/^[\x21-\x7e]+$/.test(auth.token)) throw new ConfigError('`access.token` holds a space, a line break or another character no token has.')
}
