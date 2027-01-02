/** Reads what a real Drupal answered for unpublished content. `README.md` says how it was asked. */

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'
import type { Resource } from 'decoupled-drupal-mock'

/** One of the two sites that were asked. */
export type SiteName = 'with' | 'without'

export interface ProbeSite {
  core: string
  contentModeration: boolean
  /** What a visitor may do, of what bears on the answers. */
  visitor: string[]
  /** The internal id of each account, by its name. */
  accounts: Record<string, string>
  /** The UUIDs of what the setup made, by a name for it. */
  ids: Record<string, string>
  /** Every node, media item, block and term by its UUID. */
  entities: Record<string, Record<string, { id: string, bundle: string, published: boolean, uid: string | null }>>
}

export interface ProbeAnswer {
  /** Its number in the run. */
  n: number
  /** Who asked, or nobody for a visitor. */
  account: string | null
  /** What the account may do, or nothing for a visitor and for the first account, which may do all. */
  permissions: string[] | null
  /** The collection or the reference field, such as `node/article`. */
  what?: string
  kind?: 'collection' | 'single' | 'paged' | 'router' | 'include' | 'related' | 'relationship'
  query?: string
  /** The unpublished resources it was asked for the sake of: one of another author, and the account's own. */
  targets?: Record<string, string>
  /** The name of a request to a node with a later draft, or with a translation. */
  request?: string
  node?: string
  lang?: string
  url: string
  status: number
  headers: Record<string, string>
  body: { data?: Resource | Resource[] | null, included?: Resource[], errors?: Array<{ detail?: string }>, meta?: unknown, links?: Record<string, { href: string }> }
}

const read = (file: string): unknown => JSON.parse(gunzipSync(readFileSync(fileURLToPath(new URL(file, import.meta.url)))).toString('utf8'))

/** The two sites. */
export const sites = (): Record<SiteName, ProbeSite> => read('sites.json.gz') as Record<SiteName, ProbeSite>

/**
 * The answers of a run, each as the site gave it.
 *
 * @param name - The file in `answers`, without its extension.
 */
export const answersOf = (name: string): ProbeAnswer[] => {
  // Each copy of a resource is in the file once, and a body has its place in that list.
  const { resources, answers } = read(`answers/${name}.json.gz`) as { resources: Resource[], answers: Array<ProbeAnswer & { body: { data?: unknown, included?: number[] } }> }
  const at = (item: unknown): unknown => typeof item === 'number' ? resources[item] : item
  return answers.map((answer) => {
    const { data, included } = answer.body
    const body = { ...answer.body, ...(data === undefined ? {} : { data: Array.isArray(data) ? data.map(at) : at(data) }), ...(included ? { included: included.map(at) } : {}) }
    return { ...answer, body } as ProbeAnswer
  })
}
