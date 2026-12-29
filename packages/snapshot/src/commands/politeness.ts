// How the `record` command spares the site: what the config says, and what holds where it says nothing.
// It must not send a request or print.
import type { Config } from '../config/index.ts'
import { mayBeProduction, PRODUCTION_POLITENESS } from '../production.ts'
import type { Politeness } from '../site/client.ts'
import { SLOW_MS } from '../site/rules.ts'
import { version } from '../version.ts'

/** What the tool calls itself. It names nobody, so whoever runs it can add a contact with `politeness.userAgent`. */
const userAgent = (): string => `decoupled-drupal-mock-snapshot/${version()}`

/**
 * The politeness a site is recorded with. A site that may be production gets the strict rules, whoever reads it.
 *
 * @param config - The config, whose own settings win.
 */
export const politenessOf = ({ baseUrl, politeness }: Pick<Config, 'baseUrl' | 'politeness'>): Politeness => ({ userAgent: userAgent(), ...(mayBeProduction(baseUrl) ? PRODUCTION_POLITENESS : {}), ...politeness })

/**
 * What the rules of a recording mean for whoever runs it.
 *
 * @param politeness - The rules.
 * @returns A line for each thing to know, or none when no rule is set.
 */
export const noticesOf = ({ maxRequests, stopOn503, stopAfterErrors, stopAfterSlow, slowMs = SLOW_MS, askOnce }: Politeness): string[] => {
  const stops = [
    ...(maxRequests ? [`before request ${maxRequests + 1}`] : []),
    ...(stopOn503 ? ['at the first 503'] : []),
    ...(stopAfterErrors ? [`when ${stopAfterErrors} requests in a row fail and the site no longer answers what it had`] : []),
    ...(stopAfterSlow ? [`at ${stopAfterSlow} answers in a row slower than ${slowMs} ms`] : []),
  ]
  return [
    ...(stops.length ? [`This run stops ${stops.join(', or ')}.`] : []),
    ...(askOnce ? ['Each URL is asked for once, and a repeat is answered from this run. So a collection that changes while it is read goes unnoticed, and a page that failed is not tried again. `politeness.askOnce` sets this.'] : []),
  ]
}
