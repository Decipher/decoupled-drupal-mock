/** The order of the query parameters in what a recording asks for, judged by what a small Drupal received. */

import { afterEach, expect, it } from 'vitest'
import { recordSiteOf, row } from './sanitize-site'
import type { Row } from './sanitize-site'
import { closeServers } from './serve'

afterEach(closeServers)

/** The one order. A URL has the ones it needs of these. */
const ORDER = ['sort', 'page[offset]', 'page[limit]', 'filter']
/** The parameters of a request, with every key of a filter as one name. */
const namesIn = (line: string): string[] => [...new Set([...new URL(line.split(' ')[1]!, 'http://site.test').searchParams.keys()].map((name) => name.replace(/^filter\[.*/, 'filter')))]

it('is the same in every request of the recorder, and the operator\'s in the ones a config names', async () => {
  const nodes = [1, 3, -2].map((id): Row => ({ ...row('node--page', `n${Math.abs(id)}`, { drupal_internal__nid: Math.abs(id) }), ...(id < 0 ? { visitor: 'none' } : {}) }))
  const view = (id: string) => row('view--view', id, { drupal_internal__id: id, dependencies: {} }).resource
  const [views, start, byId] = ['/jsonapi/view/view', 'page%5Blimit%5D=50', 'sort=id&page%5Blimit%5D=50']
  const past = 'filter%5Bafter%5D%5Bcondition%5D%5Bpath%5D=id&filter%5Bafter%5D%5Bcondition%5D%5Boperator%5D=%3E&filter%5Bafter%5D%5Bcondition%5D%5Bvalue%5D=b'
  const own = ['/jsonapi/node/page?page[limit]=1&sort=drupal_internal__nid', '/jsonapi/node/page?filter[title]=a&page[limit]=2&page[offset]=0']
  const { code, out, lines } = await recordSiteOf({
    types: { 'node--page': nodes, 'view--view': [], 'menu--menu': ['m', 'n'].map((id) => row('menu--menu', id, { dependencies: {} })) },
    pages: ['node--page'],
    more: {
      // Drupal Canvas's query takes no offset, so the views are read by id.
      [`${views}?${start}`]: { body: { data: [view('a')], links: { next: { href: `${views}?page%5Boffset%5D=1&${start}` } } } },
      [`${views}?page%5Boffset%5D=1&${start}`]: { status: 500, body: { errors: [{ detail: 'array_slice(): Argument #2 ($offset) must be of type int, string given' }] } },
      [`${views}?${byId}`]: { body: { data: [view('a'), view('b')], links: {} } },
      [`${views}?${byId}&${past}`]: { body: { data: [], links: {} } },
      // The menus come in another order the second time, so they are read again with pages of another size.
      '/jsonapi/menu/menu?page%5Boffset%5D=0': { body: { data: ['n', 'm'].map((id) => row('menu--menu', id).resource), links: {} } },
    },
  }, { languages: { en: '' }, drupal: { core: '11.5.1', profile: 'minimal', modules: {} }, hiddenFields: true, routes: [own[0]] }, { visitor: true, requests: [own[1]!] })
  expect(code, out.join('\n')).toBe(0)
  const asked = lines()
  expect(asked).toEqual(expect.arrayContaining(own.map((path) => `GET ${path}`)))
  const built = asked.filter((line) => !own.includes(line.slice(4))).map(namesIn)
  const several = new Set(built.filter((names) => names.length > 1).map((names) => names.join(' ')))
  // Each of these is asked for, so the order is not proved by requests that were never sent.
  expect([...several].sort()).toEqual(['page[offset] page[limit]', 'sort page[limit]', 'sort page[limit] filter', 'sort page[offset] page[limit]'])
  for (const names of built.filter((names) => names.some((name) => ORDER.includes(name)))) expect(names).toEqual(ORDER.filter((name) => names.includes(name)))
})
