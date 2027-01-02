/**
 * Canvas Headless's routes, as a visitor reads them and, where the build has a preview token, as an editor does. It only
 * reads. How a preview token is got is not its concern: it is given a function that gets one.
 */

import type { Recorded, Resource } from 'decoupled-drupal-mock'
import { CANVAS_BAD_REQUEST, CANVAS_NOT_FOUND } from 'decoupled-drupal-mock'
import { SiteError } from '../site/errors.ts'
import { apart, CACHED } from './cache.ts'
import type { RecordContext } from './context.ts'
import { counted } from './progress.ts'
import { record } from './routes.ts'

/** How a build that previews gets the token the content API's drafts are read with. */
export interface CanvasPreview {
  /** The account it previews as. */
  account: string
  /** Gets a token, and the assertion's claims as they are recorded. Called again when a token lapses. */
  signIn: () => Promise<{ token: string, claims: Recorded }>
}

/** What the site's Canvas Headless is recorded with, once it has been asked for. */
export interface CanvasSite {
  /** Whether the site runs it. */
  present: boolean
  /** The preview token in use, where the build previews. */
  previewToken?: string
}

/** Gets a preview token and records the claims it came with. */
const previewSignIn = async (context: RecordContext, preview: CanvasPreview): Promise<string> => {
  const { token, claims } = await preview.signIn()
  context.recorded['POST /canvas-headless/assertion#claims'] = claims
  return token
}

/**
 * Finds whether the site runs Canvas Headless, asked once: its content API answers the front page, where a site without
 * it has no such route. Where it does, records what is the same for every path: the site data, a path Canvas does not
 * know and one it refuses. A path Canvas does not know answers one problem document, recorded once by a path no
 * site has, which the engine gives every path it has no recording of. A `requestUri` Canvas refuses is recorded once too.
 *
 * @param context - The recording.
 * @param preview - How to preview, for a build that does.
 */
export const openCanvas = async (context: RecordContext, preview?: CanvasPreview): Promise<CanvasSite> => {
  const { client, log } = context
  const front = await client.get('/canvas/content-api?requestUri=/')
  if (front.status !== 200 || !front.headers['content-type']?.includes('json')) return { present: false }
  log('Canvas Headless: the site data, a path no site has and a path that is not site-relative')
  await record(context, '/canvas/api/v0/site-data')
  await record(context, `/canvas/content-api?requestUri=${encodeURIComponent(CANVAS_NOT_FOUND)}`)
  await record(context, `/canvas/content-api?requestUri=${encodeURIComponent(CANVAS_BAD_REQUEST)}`)
  if (!preview) return { present: true }
  log(`Canvas Headless: previews, as ${preview.account}`)
  const previewToken = await previewSignIn(context, preview)
  // A token Drupal does not know, answered as Canvas answers any request with one.
  context.recorded['GET /canvas/content-api#unauthorized'] = apart(await client.get('/canvas/content-api?requestUri=%2F', { authorization: 'Bearer decoupled.drupal.mock' }, CACHED), context.cache)
  return { present: true, previewToken }
}

/**
 * What the entity endpoint is asked for: each resource's entity type and internal id. A resource JSON:API omits for every
 * user has no attributes to read the id from, so it is left out and logged.
 */
const entitiesOf = ({ log }: RecordContext, resources: Resource[], entityType: string, idField: string): Array<readonly [string, unknown]> => resources.flatMap(({ type, id, attributes }) => {
  if (attributes) return [[entityType, (attributes as Record<string, unknown>)[idField]] as const]
  log(`  ${type}: ${id} is omitted for every user and has no data, so Canvas Headless is not asked for it`)
  return []
})

/**
 * Records the content API for each path, and the entity endpoint for each Canvas page and node. A build that previews
 * records each as an editor too.
 *
 * @param context - The recording.
 * @param site - What `openCanvas` found. A lapsed preview token is replaced in it.
 * @param paths - The paths the router was asked for.
 * @param resources - The language's resources, by type.
 * @param preview - How to preview, for a build that does.
 */
export const recordCanvas = async (context: RecordContext, site: CanvasSite, paths: string[], resources: Record<string, Resource[]>, preview?: CanvasPreview): Promise<void> => {
  if (!site.present) return
  context.log(`Canvas Headless: ${paths.length} paths`)
  const entities = [
    ...entitiesOf(context, resources['canvas_page--canvas_page'] || [], 'canvas_page', 'drupal_internal__id'),
    ...Object.entries(resources).filter(([type]) => type.startsWith('node--')).flatMap(([, list]) => entitiesOf(context, list, 'node', 'drupal_internal__nid')),
  ]
  const requests = [...paths.map((path) => `/canvas/content-api?requestUri=${encodeURIComponent(path)}`), ...entities.map(([type, id]) => `/canvas/content-api/entity?type=${type}&id=${String(id)}`)]
  for (const request of counted(context.progress, 'Canvas Headless', requests)) {
    await record(context, request)
    if (!preview || !site.previewToken) continue
    // A preview token lives 900 seconds, and a crawl can outlast it. A refusal then is the lapsed token, not the draft.
    if ((await record(context, request, { authorization: `Bearer ${site.previewToken}` }, '#preview')).status !== 401) continue
    site.previewToken = await previewSignIn(context, preview)
    const again = await record(context, request, { authorization: `Bearer ${site.previewToken}` }, '#preview')
    if (again.status === 401) throw new SiteError(`${request} refused a preview token issued a moment before, so it records no draft.`)
  }
}
