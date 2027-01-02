// Whether a site may be production, by its host name alone. It sends no request and resolves no name.
// It can be wrong both ways, and whatever is printed because of it says so.
import type { Politeness } from './site/client.ts'
import { SLOW_MS } from './site/rules.ts'

/** Said wherever the check decides something. */
export const BY_NAME = 'This check reads only the host name, and can be wrong.'

/**
 * How a site that may be production is read, where the config does not say. The numbers are provisional: nothing was
 * measured yet, and they are set from a measurement later.
 */
export const PRODUCTION_POLITENESS = {
  delayMs: 250,
  stopOn503: true,
  stopAfterErrors: 3,
  stopAfterSlow: 5,
  slowMs: SLOW_MS,
  askOnce: true,
} satisfies Politeness

/** The domains that only resolve on a developer's machine or network. */
const DEVELOPMENT_DOMAINS = ['localhost', 'test', 'local', 'ddev.site']

/** The labels that name an environment other than production. */
const ENVIRONMENTS = new Set(['dev', 'stage', 'staging', 'test', 'uat', 'preview'])

/** Loopback, and the ranges RFC 1918 keeps for private networks. A URL has every form of an IPv4 address in four parts. */
const isPrivateV4 = (host: string): boolean => /^\d+\.\d+\.\d+\.\d+$/.test(host) && /^(?:127|10|192\.168|172\.(?:1[6-9]|2\d|3[01]))\./.test(host)

/** Loopback, and the unique local addresses, `fc00::/7`. A URL has an IPv6 address in brackets, in its short form. */
const isPrivateV6 = (host: string): boolean => host === '[::1]' || /^\[f[cd][\da-f]{2}:/.test(host)

/** The top-level domain of a country: two letters, or one in the country's own script. */
const COUNTRY = /^(?:[a-z]{2}|xn--.+)$/

/**
 * The labels of a host that may name an environment. The last ones are the domain somebody registered, so `test.com` and
 * `www.example.dev` say nothing of one. That is two labels, or up to three under a country's domain, as in `com.au`. No
 * list of those is kept here, so three are taken there. A host of one label is a name on the operator's own network.
 */
const environmentLabels = (host: string): string[] => {
  const labels = host.split('.')
  return labels.length === 1 ? labels : labels.slice(0, COUNTRY.test(labels.at(-1)!) ? -3 : -2)
}

const hostOf = (address: string): string => new URL(address).hostname.replace(/\.$/, '')

/** Whether a host is a loopback or private address, or is in a development domain. */
const isPrivate = (host: string): boolean => isPrivateV4(host) || isPrivateV6(host) || DEVELOPMENT_DOMAINS.some((domain) => host === domain || host.endsWith(`.${domain}`))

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

/**
 * Whether a site may be production. It is, unless its host is a loopback or private address, is in a development domain
 * or has a label that names another environment.
 *
 * @param address - The site's address, a full URL.
 */
export const mayBeProduction = (address: string): boolean => {
  const host = hostOf(address)
  return !isPrivate(host) && !environmentLabels(host).some((label) => ENVIRONMENTS.has(label))
}
