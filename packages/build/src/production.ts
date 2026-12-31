// Whether a site may be production, by its host name alone. It sends no request and resolves no name.
// It can be wrong both ways, and whatever is printed because of it says so.
import { hostOf, isPrivate } from './own-network.ts'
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

/** The labels that name an environment other than production. */
const ENVIRONMENTS = new Set(['dev', 'stage', 'staging', 'test', 'uat', 'preview'])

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
