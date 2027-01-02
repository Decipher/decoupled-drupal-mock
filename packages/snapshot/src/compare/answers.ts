// What changed among recorded answers. It is given values and returns what it found.
import { CANVAS_BAD_REQUEST, CANVAS_NOT_FOUND } from 'decoupled-drupal-mock'
import type { Recorded } from 'decoupled-drupal-mock'
import { comparable } from 'decoupled-drupal-mock/testing'
import type { RecordedWrite } from 'decoupled-drupal-mock/recorded-writes'
import { INSTALL_TIMES } from './align.ts'
import type { AnswerChanges, Content, Shape, StatusChange } from './findings.ts'
import type { ReferenceMeta } from './reference-meta.ts'
import { same } from './sides.ts'

/** An answer to a line of the requests file. */
export interface RecordedRead { request: string, as?: string, status: number, headers?: Record<string, string>, body: unknown }

/** A request as it is printed, with the account that sent it. */
export const nameOf = ({ request, as }: Pick<RecordedRead, 'request' | 'as'>): string => `${as ? `@${as} ` : ''}GET ${request}`

/** A themed page of Drupal's, which differs in every build by the hashes of its aggregated CSS and JavaScript. */
const themed = (body: unknown): boolean => typeof body === 'string' && body.trimStart().startsWith('<')

/** The relationships of a resource, without the keys that all references of a field gained or lost in their meta. */
const withoutKeys = (type: string, relationships: Record<string, unknown>, leftOut: ReferenceMeta['leftOut']): object => Object.fromEntries(Object.entries(relationships).map(([field, value]) => {
  const keys = leftOut(type, field)
  const { data } = Object(value) as { data?: unknown }
  if (!keys.size || !data) return [field, value]
  const strip = (target: { meta?: object }): object => ({ ...target, meta: Object.fromEntries(Object.entries(target.meta ?? {}).filter(([key]) => !keys.has(key))) })
  return [field, { ...(value as object), data: Array.isArray(data) ? data.map(strip) : strip(data) }]
}))

/** A body as far as it is compared: without the times an install or a visit makes, and without those keys, in each resource it holds at any depth. */
const settled = (value: unknown, leftOut: ReferenceMeta['leftOut']): unknown => {
  if (Array.isArray(value)) return value.map((item) => settled(item, leftOut))
  if (!value || typeof value !== 'object') return value
  const isResource = 'type' in value && 'id' in value
  return Object.fromEntries(Object.entries(value).map(([key, item]) => {
    if (isResource && key === 'attributes') return [key, Object.fromEntries(Object.entries(Object(item) as object).filter(([name]) => !INSTALL_TIMES.includes(name)))]
    return [key, settled(isResource && key === 'relationships' ? withoutKeys(String(value.type), Object(item) as Record<string, unknown>, leftOut) : item, leftOut)]
  }))
}

/** What `record` asks Canvas on every site alike: with a token it does not know, for a path no site has, and for one it refuses. */
const OF_NO_PAGE = ['#unauthorized', ...[CANVAS_NOT_FOUND, CANVAS_BAD_REQUEST].map((path) => `?requestUri=${encodeURIComponent(path)}`)].map((end) => `/canvas/content-api${end}`)
const ofNoPage = (request: string): boolean => OF_NO_PAGE.some((end) => request.endsWith(end))

/** The routes that are asked for each page or entity, so their status can be the page's: it is there, or a visitor may read it. */
const ofOnePage = (request: string): boolean => /\/(router\/translate-path|canvas\/content-api)([/?#]|$)/.test(request) && !ofNoPage(request)

/** Whether a changed status can be due to the content. A route that fails is broken, whatever it is asked for. */
const canFollowContent = ({ request, from, to }: StatusChange): boolean => ofOnePage(request) && from < 500 && to < 500

/**
 * Compares two sets of answers by their request.
 *
 * @param from - The old answers.
 * @param to - The new ones.
 * @param leftOut - The keys that the references of a field gained or lost in their meta.
 * @param isMoved - Whether the content changed in a way that gives a page another status.
 * @returns The changes of status that belong to the shape, and what changed in the content.
 */
export const compareAnswers = (from: Record<string, Recorded> = {}, to: Record<string, Recorded> = {}, leftOut: ReferenceMeta['leftOut'], isMoved = false): { shape: StatusChange[], content: AnswerChanges } => {
  const followsContent = (change: StatusChange): boolean => isMoved && canFollowContent(change)
  const common = Object.keys(to).filter((request) => Object.hasOwn(from, request)).sort()
  const statuses = common.filter((request) => from[request]!.status !== to[request]!.status).map((request) => ({ request, from: from[request]!.status, to: to[request]!.status }))
  // `comparable` sets aside what Drupal salts afresh on every answer: the keys of omitted items' links.
  const isOther = (a: Recorded, b: Recorded): boolean => a.status === b.status && !(themed(a.body) && themed(b.body)) && !same(a.body, b.body) && !same(settled(comparable(a.body), leftOut), settled(comparable(b.body), leftOut))
  return {
    shape: statuses.filter((change) => !followsContent(change)),
    content: {
      total: Object.keys(to).length,
      added: Object.keys(to).filter((request) => !Object.hasOwn(from, request)).sort(),
      removed: Object.keys(from).filter((request) => !Object.hasOwn(to, request)).sort(),
      statuses: statuses.filter(followsContent),
      bodies: common.filter((request) => isOther(from[request]!, to[request]!)),
    },
  }
}

/** The recorded requests by the name they are printed under. */
export const byRequest = (reads: RecordedRead[] = []): Record<string, Recorded> => Object.fromEntries(reads.map((read) => [nameOf(read), { status: read.status, headers: {}, body: read.body }]))

/** Compares the write scripts of two presets by the statuses of their steps. */
export const compareWrites = (from: RecordedWrite[] = [], to: RecordedWrite[] = []): { shape: Shape['statuses']['writes'], content: Content['writes'] } => {
  const statusesOf = ({ answers }: RecordedWrite): number[] => answers.map(({ status }) => status)
  const [before, after] = [from, to].map((scripts) => new Map(scripts.map((script) => [script.name, statusesOf(script)]))) as [Map<string, number[]>, Map<string, number[]>]
  return {
    shape: [...after].filter(([script, statuses]) => before.has(script) && !same(before.get(script), statuses)).map(([script, statuses]) => ({ script, from: before.get(script)!, to: statuses })),
    content: { added: [...after.keys()].filter((script) => !before.has(script)), removed: [...before.keys()].filter((script) => !after.has(script)) },
  }
}
