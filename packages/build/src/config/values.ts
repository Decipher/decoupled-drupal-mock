// Checks the values of a config that its schema cannot, before a request is made of them.
// No message holds a value, as each may hold a secret.
import { ConfigError } from '../exit.ts'
import type { RecordOptions } from '../record/context.ts'
import { createBounds } from '../site/bounds.ts'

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
export const checkValues = ({ baseUrl, auth, politeness, languages }: Pick<RecordOptions, 'baseUrl' | 'auth' | 'politeness' | 'languages'>): void => {
  checkAddress('baseUrl', baseUrl)
  const { userAgent, skipPaths = [] } = politeness ?? {}
  if (userAgent !== undefined && !/^[\x21-\x7e](?:[\x20-\x7e]*[\x21-\x7e])?$/.test(userAgent)) throw new ConfigError('`politeness.userAgent` is empty, or holds a character no header may have.')
  // A path that names nothing would leave out the whole site.
  const wrong = skipPaths.findIndex((path) => !/^\/+[^/?#][^?#]*$/.test(path))
  if (wrong >= 0) throw new ConfigError(`\`politeness.skipPaths[${wrong}]\` must be a path on the site without a query, such as /user/.`)
  if (!auth) return
  if ('tokenUrl' in auth) {
    checkAddress('access.tokenUrl', auth.tokenUrl)
    if (createBounds(baseUrl, skipPaths, Object.values(languages)).skips(auth.tokenUrl)) throw new ConfigError('`access.tokenUrl` is below a path of `politeness.skipPaths`, so no token could be asked for. Take the path out, or give a token as `access.token`.')
  }
  // Node's error for a header it cannot send prints the header.
  else if (!/^[\x21-\x7e]+$/.test(auth.token)) throw new ConfigError('`access.token` holds a space, a line break or another character no token has.')
}
