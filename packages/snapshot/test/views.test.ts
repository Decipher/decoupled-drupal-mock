/** Views with a query: the ones a config names, and the pages a view links. Each is asked of the mock as well. */

import { createDrupal } from 'decoupled-drupal-mock'
import { loadDump } from 'decoupled-drupal-mock/node'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { recordSiteOf, resource, row } from './sanitize-site'
import type { Answer } from './serve'
import { closeServers } from './serve'

afterEach(closeServers)

const NEWS = '/jsonapi/views/news/page_1'
const view = (status = true) => ({ 'view--view': [row('view--view', 'v', { drupal_internal__id: 'news', status, display: { page_1: {} } })] })
/** A page of the view, with one resource and the link to the next page where it has one. */
const page = (id: string, next?: string): Answer => ({ headers: { 'cache-control': 'max-age=60, public' }, body: { data: [resource('node--news', id)], links: { self: { href: NEWS }, ...(next ? { next: { href: next } } : {}) }, meta: { count: 3 } } })

const run = async (more: Record<string, Answer>, config: Record<string, unknown> = {}) => {
  const recording = await recordSiteOf({ types: view(), more }, { languages: { en: '' }, ...config }, { visitor: true })
  expect(recording.code, recording.out.join('\n')).toBe(0)
  const drupal = createDrupal(loadDump(join(recording.folder, 'dump')), { baseUrl: 'https://drupal.test' })
  return {
    ...recording,
    views: Object.keys(recording.recorded()).filter((key) => key.includes('/views/')),
    /** What the mock answers: the status, and the id of the first resource. */
    ask: (path: string) => {
      const { status, body } = drupal.handle('GET', path)
      return [status, (body as { data?: Array<{ id: string }> }).data?.[0]?.id]
    },
  }
}

describe('a view with a query that `routes` names', () => {
  it.each([
    ['a page', '?page=1', ['?page=1']],
    ['an argument', '?views-argument[0]=7', ['?views-argument[0]=7', '?views-argument%5B0%5D=7']],
    ['a sort', '?views-sort[sort_by]=title&views-sort[sort_order]=ASC', ['?views-sort[sort_order]=ASC&views-sort[sort_by]=title']],
    ['a filter', '?views-filter[title]=two%20words', ['?views-filter%5Btitle%5D=two+words']],
    ['an include', '?include=uid', ['?include=uid']],
  ])('is answered by the mock with %s, however the query is written', async (_, query, asked) => {
    const { ask } = await run({ [NEWS]: page('bare'), [`${NEWS}${query}`]: page('queried') }, { routes: [`${NEWS}${query}`] })
    for (const one of asked) expect(ask(`${NEWS}${one}`)).toEqual([200, 'queried'])
    expect(ask(NEWS)).toEqual([200, 'bare'])
    expect(ask(`${NEWS}?include=other`)[0]).toBe(404)
  })
})

describe('the pages of a view', () => {
  it('are recorded as far as its answers link a next one', async () => {
    const { ask, views } = await run({ [NEWS]: page('one', `${NEWS}?page=1`), [`${NEWS}?page=1`]: page('two', `${NEWS}?page=2`), [`${NEWS}?page=2`]: page('three') })
    expect(views).toEqual([`GET ${NEWS}`, `GET ${NEWS}?page=1`, `GET ${NEWS}?page=2`])
    expect(ask(`${NEWS}?page=2`)).toEqual([200, 'three'])
  })

  it('are ten at most after the first, and the run says so', async () => {
    const pages = Object.fromEntries(Array.from({ length: 14 }, (_, index) => [index ? `${NEWS}?page=${index}` : NEWS, page(`p${index}`, `${NEWS}?page=${index + 1}`)]))
    const { views, out, lines } = await run(pages)
    expect(views).toHaveLength(11)
    expect(lines().some((line) => line.endsWith('page=11'))).toBe(false)
    expect(out).toContain(`  ${NEWS}: has more than 10 pages after the first, and the rest are not recorded. Name the ones a client asks for in \`routes\``)
  })

  it('end at one that fails, which is not recorded', async () => {
    const { views, out } = await run({ [NEWS]: page('one', `${NEWS}?page=1`), [`${NEWS}?page=1`]: { status: 403, body: { errors: [] } } })
    expect(views).toEqual([`GET ${NEWS}`])
    expect(out).toContain(`  ${NEWS}: a page after the first answered 403, so it is not recorded, and neither is any after it`)
  })

  it('end at a link to one that was read, or to another route', async () => {
    expect((await run({ [NEWS]: page('one', `${NEWS}?page=1`), [`${NEWS}?page=1`]: page('two', `${NEWS}?page=1`) })).views).toHaveLength(2)
    const { lines } = await run({ [NEWS]: page('one', '/user/logout?page=1') })
    expect(lines().filter((line) => line.includes('logout'))).toEqual([])
  })
})
