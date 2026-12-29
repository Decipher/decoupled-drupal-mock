/**
 * What Drupal says it omits from an answer. A site with `jsonapi.debug` on names each resource it leaves out, and that is
 * how a recording without drush knows that the site has it on. It sends nothing of its own.
 */

import type { SiteClient } from '../site/client.ts'

/** The first fixed release of each minor that had one, by major version, and the last minor with a release that is not. */
const FIXED: Record<number, { first: Record<number, number>, after: number }> = { 10: { first: { 6: 24 }, after: 6 }, 11: { first: { 4: 15, 5: 1 }, after: 5 }, 12: { first: { 0: 1 }, after: 0 } }

/**
 * Whether a Drupal release names what JSON:API omits only with `jsonapi.debug` on, as those with the fix for
 * SA-CORE-2026-020 do. An earlier one always names it. The engine reads a release in the same way, and a test holds the
 * two together.
 *
 * @param core - The version of Drupal core.
 */
export const namesOnlyInDebug = (core: string): boolean => {
  const [major = 0, minor = 0, patch = 0] = core.split(/[.-]/).map((part) => Number.parseInt(part, 10) || 0)
  const line = FIXED[major]
  if (!line) return major > 12
  const first = line.first[minor]
  return minor > line.after || (first !== undefined && patch >= first)
}

/** The links to what an answer omits, by the key Drupal gives each. The key is another one in every answer. */
const linksIn = (body: unknown): Record<string, unknown> => (body as { meta?: { omitted?: { links?: Record<string, unknown> } } } | null)?.meta?.omitted?.links ?? {}

/** What a recording has seen of the resources that Drupal omits. */
export interface Omissions {
  /** Whether any answer named one. */
  named: () => boolean
}

/**
 * Watches every answer of a recording for the name of a resource that it omits.
 *
 * @param client - The client the site is read with.
 * @returns The client to read it with instead, and what it has seen.
 */
export const watchOmissions = (client: SiteClient): { client: SiteClient, omissions: Omissions } => {
  let named = false
  const get: SiteClient['get'] = async (...request) => {
    const answer = await client.get(...request)
    named ||= Object.keys(linksIn(answer.body)).some((key) => key.startsWith('item--'))
    return answer
  }
  return { client: { ...client, get }, omissions: { named: () => named } }
}
