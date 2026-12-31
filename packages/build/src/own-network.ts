// Whether a host is on somebody's own machine or network, by its name alone. It imports nothing, so a command that sends no
// request can use it. It resolves no name.

/** The domains that only resolve on a developer's machine or network. */
const DEVELOPMENT_DOMAINS = ['localhost', 'test', 'local', 'ddev.site']

/** Loopback, and the ranges RFC 1918 keeps for private networks. A URL has every form of an IPv4 address in four parts. */
const isPrivateV4 = (host: string): boolean => /^\d+\.\d+\.\d+\.\d+$/.test(host) && /^(?:127|10|192\.168|172\.(?:1[6-9]|2\d|3[01]))\./.test(host)

/** Loopback, and the unique local addresses, `fc00::/7`. A URL has an IPv6 address in brackets, in its short form. */
const isPrivateV6 = (host: string): boolean => host === '[::1]' || /^\[f[cd][\da-f]{2}:/.test(host)

/** The host of a full URL, without its port or a dot at its end. */
export const hostOf = (address: string): string => new URL(address).hostname.replace(/\.$/, '')

/** Whether a host is a loopback or private address, or is in a development domain. */
export const isPrivate = (host: string): boolean => isPrivateV4(host) || isPrivateV6(host) || DEVELOPMENT_DOMAINS.some((domain) => host === domain || host.endsWith(`.${domain}`))

/**
 * Whether a host is on the operator's own machine or network by its name. A name of one label is, as no public name has
 * one. A copy of a site is not, as it may well be on the internet.
 *
 * @param address - A full URL.
 */
export const isOwnNetwork = (address: string): boolean => {
  const host = hostOf(address)
  return isPrivate(host) || !/[.[]/.test(host)
}
