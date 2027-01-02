// Checks the values of a config that its schema cannot, before a request is made of them.
// No message holds a value, as each may hold a secret.
import { ConfigError } from '../exit.ts'
import { isOwnNetwork } from '../own-network.ts'
import type { GivenOptions } from '../record/context.ts'
import { createBounds, plain } from '../site/bounds.ts'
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

/** The first part of a path on the site that has the form of a langcode, as that can be the prefix of a language. */
const prefixIn = (url: string, baseUrl: string): string | undefined => {
  const [path, root] = [plain(new URL(url).pathname), plain(new URL(baseUrl).pathname)]
  return /^\/([a-z]{2,3}(?:-[a-z0-9]+)*)\//.exec(path.startsWith(`${root}/`) ? path.slice(root.length) : path)?.[1]
}

/** Refuses a token URL that the config skips. The token is asked for before the site tells its languages. */
const checkSkipped = (tokenUrl: string, { baseUrl, languages }: { baseUrl: string, languages: GivenOptions['languages'] | undefined }, skipPaths: string[]): void => {
  const isSkipped = (prefixes: string[]): boolean => createBounds(baseUrl, skipPaths, prefixes).skips(tokenUrl)
  if (isSkipped(Object.values(languages ?? {}))) throw new ConfigError('`access.tokenUrl` is below a path of `politeness.skipPaths`, so no token could be asked for. Take the path out, or give a token as `access.token`.')
  const prefix = languages ? undefined : prefixIn(tokenUrl, baseUrl)
  if (prefix && isSkipped([prefix])) throw new ConfigError(`\`access.tokenUrl\` is below a path of \`politeness.skipPaths\` if \`${prefix}\` is the prefix of a language, and the token is asked for before the languages of the site are known. Name them as \`languages\`, take the path out, or give a token as \`access.token\`.`)
}

/**
 * Checks the addresses, the token, the politeness and the limits of a config, and that no credential is sent in the clear.
 *
 * @param config - A valid config.
 * @throws {ConfigError} When one cannot be used.
 */
export const checkValues = ({ baseUrl, auth, politeness, languages, limits = {}, identities, allowHttpCredentials }: Pick<GivenOptions, 'baseUrl' | 'auth' | 'politeness' | 'languages' | 'limits'> & Pick<Config, 'identities' | 'allowHttpCredentials'>): void => {
  checkAddress('site', baseUrl)
  const { userAgent, skipPaths = [] } = politeness ?? {}
  if (userAgent !== undefined && !/^[\x21-\x7e](?:[\x20-\x7e]*[\x21-\x7e])?$/.test(userAgent)) throw new ConfigError('`politeness.userAgent` is empty, or holds a character no header may have.')
  // A path that names nothing would leave out the whole site.
  const wrong = skipPaths.findIndex((path) => !/^\/+[^/?#][^?#]*$/.test(path))
  if (wrong >= 0) throw new ConfigError(`\`politeness.skipPaths[${wrong}]\` must be a path on the site without a query, such as /user/.`)
  for (const [type, limit] of Object.entries(limits)) if (Object.keys(limit).length !== 1) throw new ConfigError(`\`limits.${type}\` must have either \`newest\` or \`first\`.`)
  if (identities && !allowHttpCredentials) checkEncrypted('site', baseUrl, 'what signs in the accounts of `identities`')
  if (!auth) return
  if ('tokenUrl' in auth) {
    checkAddress('access.tokenUrl', auth.tokenUrl)
    checkSkipped(auth.tokenUrl, { baseUrl, languages }, skipPaths)
  }
  // Node's error for a header it cannot send prints the header.
  else if (!/^[\x21-\x7e]+$/.test(auth.token)) throw new ConfigError('`access.token` holds a space, a line break or another character no token has.')
  if (allowHttpCredentials) return
  checkEncrypted('site', baseUrl, 'the token')
  if ('tokenUrl' in auth) checkEncrypted('access.tokenUrl', auth.tokenUrl, 'the client secret')
}
