// Checks the values of a config that its schema cannot, before a request is made of them.
// No message holds a value, as each may hold a secret.
import { ConfigError } from '../exit.ts'
import type { RecordOptions } from '../record/context.ts'
import { isOwnNetwork } from '../production.ts'
import { createBounds } from '../site/bounds.ts'
import type { Config } from './index.ts'

/** Refuses an address that no request can be sent to. */
const checkAddress = (key: string, value: string): void => {
  const url = URL.canParse(value) ? new URL(value) : undefined
  if (!url || !/^https?:$/.test(url.protocol)) throw new ConfigError(`\`${key}\` must be a full address, such as https://staging.example.org.`)
  // Node refuses to send to one, and its error prints the password.
  if (url.username || url.password) throw new ConfigError(`\`${key}\` holds a user name or a password, which this tool cannot send. Take them out of the address.`)
}

/** Refuses to send a credential where anybody on the way can read it. */
const checkEncrypted = (key: string, value: string, what: string): void => {
  if (new URL(value).protocol === 'http:' && !isOwnNetwork(value)) throw new ConfigError(`\`${key}\` is an http:// address, and ${what} would be sent there without encryption. Use https://, or set \`"allowHttpCredentials": true\` in the config to send it all the same.`)
}

/**
 * Checks the addresses, the token and the politeness of a config, and that no credential is sent in the clear.
 *
 * @param config - A valid config.
 * @throws {ConfigError} When one cannot be used.
 */
export const checkValues = ({ baseUrl, auth, politeness, languages, identities, allowHttpCredentials }: Pick<RecordOptions, 'baseUrl' | 'auth' | 'politeness' | 'languages'> & Pick<Config, 'identities' | 'allowHttpCredentials'>): void => {
  checkAddress('baseUrl', baseUrl)
  const { userAgent, skipPaths = [] } = politeness ?? {}
  if (userAgent !== undefined && !/^[\x21-\x7e](?:[\x20-\x7e]*[\x21-\x7e])?$/.test(userAgent)) throw new ConfigError('`politeness.userAgent` is empty, or holds a character no header may have.')
  // A path that names nothing would leave out the whole site.
  const wrong = skipPaths.findIndex((path) => !/^\/+[^/?#][^?#]*$/.test(path))
  if (wrong >= 0) throw new ConfigError(`\`politeness.skipPaths[${wrong}]\` must be a path on the site without a query, such as /user/.`)
  if (identities && !allowHttpCredentials) checkEncrypted('baseUrl', baseUrl, 'what signs in the accounts of `identities`')
  if (!auth) return
  if ('tokenUrl' in auth) {
    checkAddress('access.tokenUrl', auth.tokenUrl)
    if (createBounds(baseUrl, skipPaths, Object.values(languages)).skips(auth.tokenUrl)) throw new ConfigError('`access.tokenUrl` is below a path of `politeness.skipPaths`, so no token could be asked for. Take the path out, or give a token as `access.token`.')
  }
  // Node's error for a header it cannot send prints the header.
  else if (!/^[\x21-\x7e]+$/.test(auth.token)) throw new ConfigError('`access.token` holds a space, a line break or another character no token has.')
  if (allowHttpCredentials) return
  checkEncrypted('baseUrl', baseUrl, 'the token')
  if ('tokenUrl' in auth) checkEncrypted('access.tokenUrl', auth.tokenUrl, 'the client secret')
}
