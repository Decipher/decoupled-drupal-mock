import { describe, expect, it, vi } from 'vitest'
import { createDrupal, createMock, parseQuery } from '../src'
import { checkInclude } from '../src/paths'
import type { Document, HiddenField, Resource } from '../src'
import { admin, dump, fieldConfigs, nodeTypes, ORIGIN, recipes, user } from './dump'

const drupal = createDrupal(dump, { baseUrl: 'https://drupal.test' })
const get = async (path: string): Promise<{ status: number, body: Document, headers: Headers }> => {
  const response = await drupal.fetch(`https://drupal.test${path}`)
  const text = await response.text()
  return { status: response.status, headers: response.headers, body: text.startsWith('<') ? { meta: { html: text } } : JSON.parse(text) as Document }
}
const ids = (document: Document): string[] => (document.data as Resource[]).map((resource) => resource.id)

describe('the index', () => {
  it('answers under each language prefix with the server\'s own origin in every link', async () => {
    const { status, body, headers } = await get('/jsonapi')
    expect(status).toBe(200)
    expect(headers.get('content-type')).toBe('application/vnd.api+json')
    expect(body.links!['node--page']).toEqual({ href: 'https://drupal.test/jsonapi/node/page' })
    expect((await get('/es/jsonapi')).body.links!.self).toEqual({ href: 'https://drupal.test/es/jsonapi' })
    expect(JSON.stringify(body)).not.toContain(ORIGIN)
  })

  it('names the language it answered in, as Drupal does on every response', async () => {
    expect((await get('/jsonapi')).headers.get('content-language')).toBe('en')
    expect((await get('/es/jsonapi')).headers.get('content-language')).toBe('es')
    expect((await get('/es/jsonapi/node/page/missing')).headers.get('content-language')).toBe('es')
    expect((await get('/router/translate-path?path=/nowhere')).headers.get('content-language')).toBe('en')
  })

  it('reads the prefix decoded, as Drupal does, and leaves a segment that will not decode as it is', async () => {
    expect((await get('/%65s/jsonapi')).headers.get('content-language')).toBe('es')
    expect((await get('/%E0%A4%A/jsonapi')).headers.get('content-language')).toBe('en')
  })
})

describe('an individual resource', () => {
  it('is served as Drupal wrote it, with its self link', async () => {
    const { status, body } = await get('/jsonapi/node/page/p-1')
    expect(status).toBe(200)
    const resource = body.data as Resource
    expect(resource.attributes!.title).toBe('About Umami')
    expect(resource.links!.self!.href).toBe('https://drupal.test/jsonapi/node/page/p-1?resourceVersion=id%3A1')
    expect(body.links!.self).toEqual({ href: 'https://drupal.test/jsonapi/node/page/p-1' })
  })

  it('applies sparse fieldsets, an empty one leaving no attributes', async () => {
    const titled = (await get('/jsonapi/node/page/p-1?fields[node--page]=title')).body.data as Resource
    expect(Object.keys(titled.attributes!)).toEqual(['title'])
    expect(titled.relationships).toBeUndefined()
    const bare = (await get('/jsonapi/node/page/p-1?fields[node--page]=')).body.data as Resource
    expect(bare.attributes).toBeUndefined()
    expect(Object.keys(bare)).toEqual(['type', 'id', 'links'])
  })

  it('includes along a path, each resource once, with fieldsets applied to the included type', async () => {
    const { body } = await get('/jsonapi/node/recipe/r-1?include=field_media_image,field_media_image.field_media_image,uid&fields[file--file]=filename')
    expect(body.included!.map((resource) => `${resource.type}:${resource.id}`)).toEqual(['media--image:m-1', 'file--file:f-1', 'user--user:u-1'])
    expect(body.included![1]!.attributes).toEqual({ filename: 'quiche.jpg' })
  })

  it('serves a related resource and a related collection', async () => {
    expect(((await get('/jsonapi/node/recipe/r-1/uid')).body.data as Resource).id).toBe('u-1')
    expect(ids((await get('/jsonapi/node/recipe/r-1/field_tags')).body)).toEqual(['t-1', 't-2'])
    expect((await get('/jsonapi/node/recipe/r-2/field_media_image')).body.data).toBeNull()
  })

  it('falls back to the default translation under a prefix without one', async () => {
    expect(((await get('/es/jsonapi/node/recipe/r-1')).body.data as Resource).attributes!.title).toBe('Quiche mediterráneo profundo')
    expect(((await get('/es/jsonapi/node/recipe/r-2')).body.data as Resource).attributes!.langcode).toBe('en')
  })

  it('is a JSON:API 404 for an unknown uuid or type, and an HTML 404 outside JSON:API', async () => {
    const missing = await get('/jsonapi/node/page/nope')
    expect(missing.status).toBe(404)
    expect(missing.body.errors![0]!.status).toBe('404')
    expect(missing.body.errors![0]!.links!.via!.href).toBe('https://drupal.test/jsonapi/node/page/nope')
    expect((await get('/jsonapi/menu_items/nope')).body.errors![0]!.detail).toContain('"menu" parameter')
    const unknownType = await get('/jsonapi/missing/test')
    expect(unknownType.status).toBe(404)
    expect(unknownType.headers.get('content-type')).toContain('text/html')
    const html = await get('/nope')
    expect(html.status).toBe(404)
    expect(html.headers.get('content-type')).toContain('text/html')
  })
})

describe('a collection', () => {
  it('filters in the shorthand form, on a nested property, and across a relationship', async () => {
    expect(ids((await get('/jsonapi/node/page?filter[status]=1')).body)).toEqual(['p-1'])
    expect(ids((await get('/jsonapi/block/block?filter[settings.provider]=block_content')).body)).toEqual(['b-2'])
    expect(ids((await get('/jsonapi/node/recipe?filter[uid.name]=umami&filter[field_difficulty]=easy')).body)).toEqual(['r-3'])
    expect(ids((await get('/jsonapi/node/recipe?filter[field_tags.id]=t-2')).body)).toEqual(['r-1'])
  })

  it('filters in the condition form with every operator Drupal takes, and in groups', async () => {
    const q = (filter: string) => get(`/jsonapi/node/recipe?${filter}`).then((r) => ids(r.body))
    expect(await q('filter[t][condition][path]=field_cooking_time&filter[t][condition][operator]=>&filter[t][condition][value]=40')).toEqual(['r-2', 'r-3'])
    expect(await q('filter[t][condition][path]=title&filter[t][condition][operator]=STARTS_WITH&filter[t][condition][value]=deep')).toEqual(['r-1'])
    expect(await q('filter[t][condition][path]=field_difficulty&filter[t][condition][operator]=IN&filter[t][condition][value][]=easy&filter[t][condition][value][]=hard')).toEqual(['r-2', 'r-3'])
    expect(await q('filter[t][condition][path]=field_cooking_time&filter[t][condition][operator]=BETWEEN&filter[t][condition][value][0]=40&filter[t][condition][value][1]=50')).toEqual(['r-3'])
    expect(await q('filter[t][condition][path]=field_media_image&filter[t][condition][operator]=IS NULL')).toEqual(['r-2', 'r-3'])
    expect(await q('filter[t][condition][path]=field_media_image&filter[t][condition][operator]=IS NOT NULL')).toEqual(['r-1'])
    expect(await q('filter[or][group][conjunction]=OR&filter[a][condition][path]=field_difficulty&filter[a][condition][value]=easy&filter[a][condition][memberOf]=or&filter[b][condition][path]=field_difficulty&filter[b][condition][value]=hard&filter[b][condition][memberOf]=or')).toEqual(['r-2', 'r-3'])
    expect(await q('filter[t][value]=Borscht&filter[t][path]=title&filter[t][operator]=<>')).toEqual(['r-1', 'r-3'])
  })

  it('refuses a filter that is no condition: the short form with no value, and the long form with no path', async () => {
    for (const query of ['filter[title][operator]=IS NOT NULL', 'filter[t][path]=title', 'filter[t][condition][operator]=IS NOT NULL']) {
      const { status, body } = await get(`/jsonapi/node/recipe?${query}`)
      expect(status, query).toBe(400)
      expect(body.errors![0]!.detail, query).toBe('You must provide a valid filter condition. Check that you have set the required keys for your filter.')
    }
  })

  it('reads a filter with a value of its own as the short form, whatever else it carries, and its group from inside', async () => {
    const q = async (query: string) => ids((await get(`/jsonapi/node/recipe?${query}`)).body)
    expect(await q('filter[title][value]=Borscht&filter[title][condition][value]=x')).toEqual(['r-2'])
    expect(await q('filter[title][value]=Borscht&filter[title][condition][path]=title&filter[title][condition][value]=x')).toEqual(['r-2'])
    expect(await q('filter[title][value]=Borscht&filter[title][group][conjunction]=OR')).toEqual(['r-2'])
    const either = (first: string, second = first) => `filter[or][group][conjunction]=OR&filter[a][path]=title&filter[a][value]=Borscht&filter[a]${first}=or&filter[b][path]=title&filter[b][operator]=<>&filter[b][value]=Borscht&filter[b]${second}=or`
    expect(await q(either('[condition][memberOf]'))).toEqual(['r-1', 'r-2', 'r-3'])
    expect(await q(either('[group][memberOf]'))).toEqual(['r-1', 'r-2', 'r-3'])
    // One beside the value is ignored, so the second condition stands outside the group and both must hold.
    expect(await q(either('[condition][memberOf]', '[memberOf]'))).toEqual([])
  })

  it('refuses an operator that is not allowed with the 400 Drupal gives', async () => {
    const { status, body } = await get('/jsonapi/node/recipe?filter[t][condition][path]=title&filter[t][condition][operator]=LIKE&filter[t][condition][value]=x')
    expect(status).toBe(400)
    expect(body.errors![0]!.detail).toBe('The \'LIKE\' operator is not allowed in a filter parameter.')
    expect(body.errors![0]!.source).toBeUndefined()
  })

  it('sorts, ascending and descending, by several keys', async () => {
    expect(ids((await get('/jsonapi/node/recipe?sort=-field_cooking_time')).body)).toEqual(['r-2', 'r-3', 'r-1'])
    expect(ids((await get('/jsonapi/taxonomy_term/tags?sort=weight')).body)).toEqual(['t-2', 't-1'])
    expect(ids((await get('/jsonapi/node/recipe?sort=field_difficulty,-title')).body)).toEqual(['r-3', 'r-2', 'r-1'])
  })

  it('sorts the text of content whatever its case, as Drupal\'s database does, and of configuration by case', async () => {
    const titled = (resource: Resource, title: string): Resource => ({ ...resource, attributes: { ...resource.attributes, title } })
    const [first, second, third] = recipes as [Resource, Resource, Resource]
    const [branding, disclaimer] = dump.resources.en!['block--block'] as [Resource, Resource]
    const themed = (resource: Resource, theme: string): Resource => ({ ...resource, attributes: { ...resource.attributes, theme } })
    const mixed = createDrupal({ ...dump, resources: { en: {
      ...dump.resources.en,
      'node--recipe': [titled(first, 'Zebra crossings'), titled(second, 'allotments'), titled(third, 'Events')],
      'block--block': [themed(branding, 'claro'), themed(disclaimer, 'Umami')],
    } } }, { baseUrl: 'https://drupal.test' })
    const sorted = async (path: string) => ids(await (await mixed.fetch(`https://drupal.test${path}`)).json() as Document)
    expect(await sorted('/jsonapi/node/recipe?sort=title')).toEqual(['r-2', 'r-3', 'r-1'])
    expect(await sorted('/jsonapi/node/recipe?sort=-title')).toEqual(['r-1', 'r-3', 'r-2'])
    expect(await sorted('/jsonapi/block/block?sort=theme')).toEqual(['b-2', 'b-1'])
  })

  it('pages with offset and limit, writing next and prev as Drupal does', async () => {
    const first = (await get('/jsonapi/node/recipe?page[limit]=2&fields[node--recipe]=title')).body
    expect(ids(first)).toEqual(['r-1', 'r-2'])
    expect(first.links!.next!.href).toBe('https://drupal.test/jsonapi/node/recipe?page%5Boffset%5D=2&page%5Blimit%5D=2&fields%5Bnode--recipe%5D=title')
    expect((await get('/jsonapi/node/recipe?fields[node--recipe]=title&page[limit]=2')).body.links!.next!.href).toBe('https://drupal.test/jsonapi/node/recipe?fields%5Bnode--recipe%5D=title&page%5Boffset%5D=2&page%5Blimit%5D=2')
    expect(first.links!.prev).toBeUndefined()
    const second = (await get('/jsonapi/node/recipe?page[limit]=2&page[offset]=2')).body
    expect(ids(second)).toEqual(['r-3'])
    expect(second.links!.next).toBeUndefined()
    expect(second.links!.prev!.href).toContain('page%5Boffset%5D=0')
  })

  it('writes the self link with its parameters sorted by name and their inner order kept, as Drupal does', async () => {
    const { body } = await get('/jsonapi/node/page?page[limit]=1&fields[node--page]=')
    expect(body.links!.self!.href).toBe('https://drupal.test/jsonapi/node/page?fields%5Bnode--page%5D=&page%5Blimit%5D=1')
    expect((await get('/jsonapi/node/page?filter[status]=1&filter[langcode]=en&fields[node--page]=title')).body.links!.self!.href).toBe('https://drupal.test/jsonapi/node/page?fields%5Bnode--page%5D=title&filter%5Bstatus%5D=1&filter%5Blangcode%5D=en')
  })

  it('includes from every resource of the page', async () => {
    const { body } = await get('/jsonapi/node/recipe?include=field_tags')
    expect(body.included!.map((resource) => resource.id)).toEqual(['t-1', 't-2'])
  })

  it('refuses a method the route forbids, and a write without the permission', async () => {
    expect((await drupal.fetch('https://drupal.test/jsonapi/block/block', { method: 'POST', body: '{}' })).status).toBe(405)
    expect((await drupal.fetch('https://drupal.test/jsonapi/node/page', { method: 'POST', body: '{}' })).status).toBe(403)
  })
})

describe('the query parser', () => {
  it('nests brackets, appends an empty bracket or a repeated key, and keeps indexed values', () => {
    expect(parseQuery('filter[a][condition][value][]=x&filter[a][condition][value][]=y&sort=a&sort=b&page[limit]=5&v[0]=p&v[1]=q')).toEqual({
      filter: { a: { condition: { value: ['x', 'y'] } } },
      sort: ['a', 'b'],
      page: { limit: '5' },
      v: { 0: 'p', 1: 'q' },
    })
  })
})

describe('a configuration type whose query refuses an offset, as Drupal Canvas\'s does', () => {
  it('answers any page[offset] with the recorded error, its via link naming the request', async () => {
    const refused = await get('/jsonapi/block/block?page[offset]=50&page[limit]=50')
    expect(refused.status).toBe(500)
    const error = (refused.body.errors as unknown as Array<{ detail: string, links: { via: { href: string } } }>)[0]!
    expect(error.detail).toContain('array_slice()')
    expect(error.links.via.href).toBe('https://drupal.test/jsonapi/block/block?page[offset]=50&page[limit]=50')
    expect((await get('/jsonapi/block/block?filter[status]=1&page[offset]=1')).status).toBe(500)
  })

  it('still answers the type without an offset, and other types with one', async () => {
    expect((await get('/jsonapi/block/block')).status).toBe(200)
    expect((await get('/jsonapi/block/block?page[limit]=1')).status).toBe(200)
    expect((await get('/jsonapi/node/page?page[offset]=1')).status).toBe(200)
  })
})

describe('recorded routes', () => {
  it('answers Decoupled Router and JSON:API Menu Items from the recordings, relinked', async () => {
    const route = await get('/router/translate-path?path=%2Fabout-umami')
    expect(route.status).toBe(200)
    expect((route.body as unknown as { resolved: string }).resolved).toBe('https://drupal.test/about-umami')
    // JSON:API Menu Items applies its own filters to the recording; a query with another is no recording's.
    expect(ids((await get('/jsonapi/menu_items/main')).body)).toEqual(['ml-1', 'ml-2', 'ml-3', 'ml-4'])
    expect(ids((await get('/jsonapi/menu_items/main?filter[enabled]=1&filter[menu_name]=main')).body)).toEqual(['ml-1', 'ml-2', 'ml-3'])
    expect(ids((await get('/jsonapi/menu_items/main?filter[max_depth]=1')).body)).toEqual(['ml-1', 'ml-2', 'ml-4'])
    expect(ids((await get('/jsonapi/menu_items/main?filter[parent]=ml-2')).body)).toEqual(['ml-3'])
    expect(Object.keys(((await get('/jsonapi/menu_items/main?fields[menu_link_content--menu_link_content]=title')).body.data as Resource[])[0]!.attributes!)).toEqual(['title'])
    expect((await get('/jsonapi/menu_items/main?filter[nope]=1')).status).toBe(404)
    expect((await get('/router/translate-path?path=%2Fnope')).status).toBe(404)
  })

  it('finds a path whether or not its escapes were encoded again for the query, as Drupal decodes it twice', async () => {
    const about = dump.recorded['GET /router/translate-path?path=%2Fabout-umami']!
    const coccion = { ...about, body: { ...(about.body as object), label: 'Cocción' } }
    const router = createDrupal({ ...dump, recorded: { ...dump.recorded, 'GET /es/router/translate-path?path=%2Fes%2Ftags%2Fcocci%C3%B3n': coccion } }, { baseUrl: 'https://drupal.test' })
    const lookup = (path: string) => router.handle('GET', `https://drupal.test/es/router/translate-path?path=${path}`)
    for (const path of ['/es/tags/cocción', '%2Fes%2Ftags%2Fcocci%C3%B3n', '%2Fes%2Ftags%2Fcocci%25C3%25B3n']) {
      expect(await lookup(path)).toMatchObject({ status: 200, body: { label: 'Cocción' } })
    }
    // A path that is not there is named as it was asked, and a bare percent sign is no escape.
    expect(await lookup('%2Fes%2Fnad%25C3%25B3')).toMatchObject({ status: 404, body: { message: 'Unable to resolve path /es/nad%C3%B3.' } })
    expect(await lookup('%2Fes%2F100%25')).toMatchObject({ status: 404, body: { message: 'Unable to resolve path /es/100%.' } })
  })

  it('resolves a path whatever else the router is sent, and answers in JSON alone', async () => {
    const about = await get('/router/translate-path?path=%2Fabout-umami')
    for (const query of ['path=/about-umami&_format=json', 'path=/about-umami&foo=bar', 'foo=bar&path=/about-umami']) {
      expect(await get(`/router/translate-path?${query}`), query).toMatchObject({ status: 200, body: about.body })
    }
    expect((await drupal.fetch('https://drupal.test/router/translate-path?path=/about-umami&_format=xml')).status).toBe(406)
    expect((await get('/router/translate-path?path=/nope&foo=bar')).status).toBe(404)
  })

  it('prefers a recording of the whole query to one of the path alone, under a language prefix too', async () => {
    const answer = (label: string) => ({ status: 200, headers: {}, body: { label, entity: { langcode: 'es' } } })
    const query = '_format=json&path=%2Fes%2Fonly-here'
    const resolved = async (from: ReturnType<typeof createDrupal>) => (await from.fetch(`https://drupal.test/router/translate-path?${query}`)).json()
    const own = createDrupal({ ...dump, recorded: { ...dump.recorded, [`GET /es/router/translate-path?${query}`]: answer('own') } }, { baseUrl: 'https://drupal.test' })
    expect(await resolved(own)).toMatchObject({ label: 'own' })
    const dropped = createDrupal({ ...dump, recorded: { ...dump.recorded, 'GET /router/translate-path?_format=json&path=%2Fonly-here': answer('dropped') } }, { baseUrl: 'https://drupal.test' })
    expect(await resolved(dropped)).toMatchObject({ label: 'dropped' })
  })

  it('finds a path sent with its own query or fragment, as Drupal leaves both out', async () => {
    const about = await get('/router/translate-path?path=%2Fabout-umami')
    expect(about.status).toBe(200)
    for (const suffix of ['%3Fpage%3D1', '%23team', '%3Fpage%3D1%23team']) {
      expect(await get(`/router/translate-path?path=%2Fabout-umami${suffix}`)).toMatchObject({ status: 200, body: about.body })
    }
    // A path that is not there is still a 404, named as it was asked.
    expect(await get('/router/translate-path?path=%2Fnope%3Fpage%3D1')).toMatchObject({ status: 404, body: { message: 'Unable to resolve path /nope?page=1.' } })
  })

  it('names a path as it was asked when its 404 was recorded, and leaves the recording as it is', async () => {
    const recorded = { status: 404, headers: { 'content-type': 'application/json' }, body: { message: 'Unable to resolve path /nope.', details: 'Recorded.' } }
    const router = createDrupal({ ...dump, recorded: { ...dump.recorded, 'GET /router/translate-path?path=%2Fnope': recorded } }, { baseUrl: 'https://drupal.test' })
    const lookup = (path: string) => router.handle('GET', `https://drupal.test/router/translate-path?path=${path}`)
    expect(await lookup('%2Fnope%3Fpage%3D1')).toMatchObject({ status: 404, body: { message: 'Unable to resolve path /nope?page=1.', details: 'Recorded.' } })
    expect(await lookup('%2Fnope')).toMatchObject({ status: 404, body: recorded.body })
  })

  it('answers a path under another language\'s prefix as Decoupled Router does: in the path\'s language when the answer names one, otherwise without the prefix', async () => {
    const about = dump.recorded['GET /router/translate-path?path=%2Fabout-umami']!
    const entity = (about.body as { entity: object }).entity
    const sobre = { ...about, headers: { ...about.headers, 'content-language': 'es' }, body: { ...(about.body as object), entity: { ...entity, langcode: 'es' }, label: 'Sobre Umami' } }
    const recetas = { ...about, body: { resolved: 'https://drupal.invalid/es/recetas', isHomePath: false, view: { view_id: 'recipes' }, label: 'Recetas' } }
    const recetasDruxt = { ...recetas, body: { ...recetas.body, isHomePath: true, view: { view_id: 'recipes', langcode: 'es' } } }
    const router = createDrupal({ ...dump, recorded: { ...dump.recorded, 'GET /es/router/translate-path?path=%2Fes%2Fsobre-umami': sobre, 'GET /es/router/translate-path?path=%2Fes%2Frecetas': recetas, 'GET /es/router/translate-path?path=%2Fes%2Frecipes': recetasDruxt } }, { baseUrl: 'https://drupal.test' })
    const lookup = async (path: string) => {
      const response = await router.fetch(`https://drupal.test${path}`)
      return { status: response.status, language: response.headers.get('content-language'), body: await response.json() as { label?: string, message?: string, isHomePath?: boolean } }
    }
    expect(await lookup('/router/translate-path?path=%2Fes%2Fabout-umami')).toMatchObject({ status: 200, body: { label: 'About Umami' } })
    expect(await lookup('/es/router/translate-path?path=/es/sobre-umami')).toMatchObject({ status: 200, body: { label: 'Sobre Umami' } })
    // An answer that names its language, as an entity's does, resolves in the language of the path's prefix. The answer
    // is in the router's language.
    expect(await lookup('/router/translate-path?path=/es/sobre-umami')).toMatchObject({ status: 200, language: 'en', body: { label: 'Sobre Umami' } })
    // A stock view's answer does not. The rest resolves in the router's language, where a Spanish view path is not found.
    expect(await lookup('/router/translate-path?path=/es/recetas')).toMatchObject({ status: 404, body: { message: 'Unable to resolve path /es/recetas.' } })
    // A view whose answer names its language, as Druxt's patch for views adds, follows the path as an entity does.
    // It is the front page in Spanish only, so it is not the home path under the English router.
    expect(await lookup('/router/translate-path?path=/es/recipes')).toMatchObject({ status: 200, language: 'en', body: { label: 'Recetas', isHomePath: false } })
    expect(await lookup('/es/router/translate-path?path=/es/recipes')).toMatchObject({ status: 200, body: { isHomePath: true } })
    // The prefix is matched with its case, as Drupal matches it.
    expect(await lookup('/router/translate-path?path=/ES/about-umami')).toMatchObject({ status: 404, body: { message: 'Unable to resolve path /ES/about-umami.' } })
    expect((await lookup('/router/translate-path?path=/es-about-umami')).status).toBe(404)
  })

  it('answers Decoupled Router under a language prefix as Drupal does a path it cannot resolve: in JSON', async () => {
    const route = await get('/es/router/translate-path?path=%2Fnope')
    expect(route.status).toBe(404)
    expect(route.headers.get('content-type')).toBe('application/json')
    expect(route.body).toMatchObject({ message: 'Unable to resolve path /nope.' })
  })
})

describe('a type no module lets a visitor filter', () => {
  const guarded = createDrupal({ ...dump, access: { ...dump.access, en: { ...dump.access?.en, 'node--page': { ...dump.access?.en?.['node--page'], unfilterable: true } } } }, { baseUrl: 'https://drupal.test' })
  const list = async (drupal: ReturnType<typeof createDrupal>, path: string, headers: Record<string, string> = {}) => (JSON.parse(await (await drupal.fetch(`https://drupal.test${path}`, { headers })).text()) as Document).data as Resource[]

  it('answers a visitor\'s filtered collection with nothing, as JSON:API\'s query guard does, and an unfiltered one in full', async () => {
    expect(await list(guarded, '/jsonapi/node/page?filter[title]=About%20Umami')).toEqual([])
    expect((await list(guarded, '/jsonapi/node/page')).length).toBeGreaterThan(0)
    expect((await list(drupal, '/jsonapi/node/page?filter[title]=About%20Umami')).length).toBe(1)
  })

  it('matches nothing through a relationship into such a type, and leaves the relationship\'s meta and an OR group alone', async () => {
    const en = dump.access?.en
    const users = createDrupal({ ...dump, access: { ...dump.access, en: { ...en, 'user--user': { ...en?.['user--user'], unfilterable: true }, 'file--file': { ...en?.['file--file'], unfilterable: true } } } }, { baseUrl: 'https://drupal.test' })
    expect(await list(users, '/jsonapi/node/page?filter[uid.id]=u-1')).toEqual([])
    // A language with no page of its own lists the default language's pages, and the guard reads those.
    expect((await list(drupal, '/es/jsonapi/node/page?filter[uid.id]=u-1')).length).toBeGreaterThan(0)
    expect(await list(users, '/es/jsonapi/node/page?filter[uid.id]=u-1')).toEqual([])
    expect((await list(drupal, '/jsonapi/node/page?filter[uid.id]=u-1')).length).toBeGreaterThan(0)
    expect(await list(users, '/jsonapi/media/image?filter[field_media_image.id]=f-1')).toEqual([])
    expect((await list(users, '/jsonapi/media/image?filter[field_media_image.meta.alt]=A%20quiche')).length).toBe(1)
    const either = 'filter[g][group][conjunction]=OR&filter[a][condition][path]=uid.id&filter[a][condition][value]=u-1&filter[a][condition][memberOf]=g&filter[b][condition][path]=title&filter[b][condition][value]=About%20Umami&filter[b][condition][memberOf]=g'
    expect((await list(users, `/jsonapi/node/page?${either}`)).map((page) => page.attributes!.title)).toEqual(['About Umami'])
    const admin = { authorization: `Bearer ${users.tokenFor('admin').access}` }
    expect((await list(users, '/jsonapi/node/page?filter[uid.id]=u-1', admin)).length).toBeGreaterThan(0)
  })
})

describe('Canvas Headless\'s content API', () => {
  const problem = { status: 404, headers: { 'content-type': 'application/problem+json' }, body: { type: 'about:blank', title: 'Not Found', status: 404 } }
  const page = { status: 200, headers: { 'content-type': 'application/json' }, body: { content: { element: 'drupal-markup' }, context: { site: { baseUrl: ORIGIN } } } }
  const canvas = createDrupal({ ...dump, recorded: { ...dump.recorded, 'GET /canvas/content-api?requestUri=%2Fcanvas': page, 'GET /canvas/content-api?requestUri=%2Fdecoupled-drupal-mock%2Fnot-found': problem } }, { baseUrl: 'https://drupal.test' })
  const ask = async (drupal: ReturnType<typeof createDrupal>, path: string) => {
    const response = await drupal.fetch(`https://drupal.test${path}`)
    return { status: response.status, type: response.headers.get('content-type'), text: await response.text() }
  }

  it('answers a recorded path from its recording, however the client encodes it', async () => {
    for (const path of ['/canvas/content-api?requestUri=/canvas', '/canvas/content-api?requestUri=%2Fcanvas']) {
      const answer = await ask(canvas, path)
      expect(answer.status).toBe(200)
      expect(JSON.parse(answer.text)).toEqual({ content: { element: 'drupal-markup' }, context: { site: { baseUrl: 'https://drupal.test' } } })
    }
  })

  it('answers a path it has no recording of as Canvas answered the path no site has', async () => {
    const answer = await ask(canvas, '/canvas/content-api?requestUri=/nope')
    expect(answer).toMatchObject({ status: 404, type: 'application/problem+json' })
    expect(JSON.parse(answer.text)).toEqual(problem.body)
  })

  it('answers in the language of the page it is asked for, by the prefix of its requestUri', async () => {
    const spanish = { ...page, headers: { ...page.headers, 'content-language': 'es' } }
    const recorded = { ...dump, recorded: { ...dump.recorded, 'GET /canvas/content-api?requestUri=%2Fes%2Fhome': spanish, 'GET /canvas/content-api?requestUri=%2Fdecoupled-drupal-mock%2Fnot-found': problem } }
    // The mock names the language again for an extension's answer, so it is checked as well as the engine.
    for (const site of [createDrupal(recorded, { baseUrl: 'https://drupal.test' }), createMock(recorded, { baseUrl: 'https://drupal.test' })]) {
      const language = async (path: string) => (await site.fetch(`https://drupal.test${path}`)).headers.get('content-language')
      expect(await language('/canvas/content-api?requestUri=/es/home')).toBe('es')
      // A page Canvas does not know is answered in its prefix's language too, and a prefix the site has no language
      // for in the default language.
      expect(await language('/canvas/content-api?requestUri=/es/nope')).toBe('es')
      expect(await language('/canvas/content-api?requestUri=/nope')).toBe('en')
      expect(await language('/canvas/content-api?requestUri=/fr/home')).toBe('en')
    }
  })

  it('has no content API on a site the build found without Canvas', async () => {
    expect((await ask(drupal, '/canvas/content-api?requestUri=/nope')).type).toContain('text/html')
  })
})

describe('what the anonymous user may reach', () => {
  const get = async (drupal: ReturnType<typeof createDrupal>, path: string) => {
    const response = await drupal.fetch(`https://drupal.test${path}`)
    return { status: response.status, body: await response.json() as { data: Array<{ id: string }>, errors?: Array<{ detail: string }>, meta?: { omitted?: unknown } } }
  }
  const withAccess = (access: NonNullable<typeof dump.access>[string]) => createDrupal({ ...dump, access: { en: access } }, { baseUrl: 'https://drupal.test' })

  it('refuses a filter through a relationship on a field of the type it reaches', async () => {
    const { status, body } = await get(withAccess({ 'user--user': { hidden: ['name'] } }), '/jsonapi/node/recipe?filter[uid.name]=umami')
    expect(status).toBe(403)
    expect(body.errors![0]!.detail).toBe('The current user is not authorized to filter by the `name` field, given in the path `uid.entity:user.name`.')
  })

  it('takes a filter through a relationship on a field it may read', async () => {
    expect((await get(withAccess({ 'user--user': { hidden: ['name'] } }), '/jsonapi/node/recipe?filter[uid.display_name]=Umami')).status).toBe(200)
  })

  it('still refuses a field of the collection\'s own type, naming the path as given', async () => {
    const { status, body } = await get(withAccess({ 'node--recipe': { hidden: ['field_difficulty'] } }), '/jsonapi/node/recipe?filter[field_difficulty]=easy')
    expect(status).toBe(403)
    expect(body.errors![0]!.detail).toContain('given in the path `field_difficulty`')
  })

  it('lists only the resources `visible` names, and refuses the rest by id', async () => {
    const drupal = withAccess({ 'node--recipe': { visible: ['r-1'] } })
    expect((await get(drupal, '/jsonapi/node/recipe')).body.data.map((resource) => resource.id)).toEqual(['r-1'])
    expect((await get(drupal, '/jsonapi/node/recipe/r-2')).status).toBe(403)
    expect((await get(drupal, '/jsonapi/node/recipe/r-1')).status).toBe(200)
  })

  it('refuses a resource asked for with a query as the build recorded it without one', async () => {
    const path = '/jsonapi/node/recipe/r-2'
    const detail = 'The current user is not allowed to GET the selected resource. The \'view any unpublished content\' permission is required.'
    const refusal = { jsonapi: { version: '1.1' }, errors: [{ title: 'Forbidden', status: '403', detail, links: { via: { href: `${ORIGIN}${path}` } } }] }
    const drupal = createDrupal({
      ...dump,
      access: { en: { 'node--recipe': { visible: ['r-1'] } } },
      recorded: { ...dump.recorded, [`GET ${path}`]: { status: 403, headers: { 'content-type': 'application/vnd.api+json' }, body: refusal } },
    }, { baseUrl: 'https://drupal.test' })
    const asked = await get(drupal, `${path}?include=field_media_image`)
    expect(asked.status).toBe(403)
    expect(asked.body).toEqual((await get(drupal, path)).body)
    expect(asked.body.errors![0]!.detail).toBe(detail)
    // A field of the resource is another path, which the recording does not answer for.
    expect((await get(drupal, `${path}/field_media_image?include=field_media_image`)).body.errors![0]!.detail).not.toBe(detail)
  })

  it('reports a phantom as omitted: it takes a place in the collection and has no data', async () => {
    const drupal = withAccess({ 'node--recipe': { phantom: ['r-2'] } })
    const { body } = await get(drupal, '/jsonapi/node/recipe')
    expect(body.data.map((resource) => resource.id)).toEqual(['r-1', 'r-3'])
    expect(body.meta?.omitted).toBeDefined()
    expect((await get(drupal, '/jsonapi/node/recipe/r-2')).status).toBe(403)

  })

  describe('from the fix for SA-CORE-2026-020', () => {
    const on = (core: string) => createDrupal({ ...dump, manifest: { ...dump.manifest, drupal: { ...dump.manifest.drupal, core } }, access: { en: { 'node--recipe': { phantom: ['r-2'] } } } }, { baseUrl: 'https://drupal.test' })
    const ids = (body: { data: Array<{ id: string }> }) => body.data.map((resource) => resource.id)

    it('names no omitted resource, though one still takes a place in a list that is not sorted', async () => {
      const { body } = await get(on('11.5.1'), '/jsonapi/node/recipe?page[limit]=2')
      expect(ids(body)).toEqual(['r-1'])
      expect(body.meta).toBeUndefined()
    })

    it('leaves a resource the user may not view out of a sorted list before it pages', async () => {
      // By title the phantom r-2, Borscht, comes first.
      expect(ids((await get(on('11.5.0'), '/jsonapi/node/recipe?sort=title&page[limit]=1')).body)).toEqual([])
      expect(ids((await get(on('11.5.1'), '/jsonapi/node/recipe?sort=title&page[limit]=1')).body)).toEqual(['r-1'])
      // A list sorted by its ID pages before it checks access, as before.
      expect(ids((await get(on('11.5.1'), '/jsonapi/node/recipe?sort=drupal_internal__nid&page[limit]=2')).body)).toEqual(['r-1'])
    })

    it('lists configuration a visitor may see only the label of while the filter names only its label', async () => {
      const shown = Object.keys(nodeTypes[0]!.attributes!).filter((name) => name !== 'name')
      const labels = (core: string) => createDrupal({ ...dump, manifest: { ...dump.manifest, drupal: { ...dump.manifest.drupal, core } }, filters: { 'node_type--node_type': { config: true } }, access: { en: { 'node_type--node_type': { hidden: shown } } } }, { baseUrl: 'https://drupal.test' })
      expect((await get(labels('11.5.1'), '/jsonapi/node_type/node_type?filter[drupal_internal__type]=recipe')).body.data).toEqual([])
      expect((await get(labels('11.5.1'), '/jsonapi/node_type/node_type?sort=-drupal_internal__type')).body.data).toEqual([])
      expect((await get(labels('11.5.1'), '/jsonapi/node_type/node_type?filter[name]=Recipe')).body.data).toHaveLength(1)
      expect((await get(labels('11.5.1'), '/jsonapi/node_type/node_type')).body.data.length).toBeGreaterThan(1)
      expect((await get(labels('11.5.0'), '/jsonapi/node_type/node_type?filter[drupal_internal__type]=recipe')).body.data.length).toBeGreaterThan(0)
    })

    it('takes a type as configuration by its entity type in a dump built without the filter probes', async () => {
      const site = createDrupal({ ...dump, manifest: { ...dump.manifest, drupal: { ...dump.manifest.drupal, core: '11.5.1' } }, access: { en: { 'node_type--node_type': { visible: ['nt-recipe'] } } } }, { baseUrl: 'https://drupal.test' })
      expect(ids((await get(site, '/jsonapi/node_type/node_type?page[limit]=1')).body)).toEqual(['nt-recipe'])
    })

    it('names what it omits again on a site that turns on jsonapi.debug, leaving out the same resources', async () => {
      const debug = createDrupal({ ...dump, manifest: { ...dump.manifest, drupal: { ...dump.manifest.drupal, core: '11.5.1' } }, access: { en: { 'node--recipe': { phantom: ['r-2'] } } } }, { baseUrl: 'https://drupal.test', jsonapi: { debug: true } })
      const { body } = await get(debug, '/jsonapi/node/recipe?page[limit]=2')
      expect(ids(body)).toEqual(['r-1'])
      expect(Object.values((body.meta!.omitted as { links: Record<string, { href: string }> }).links).map((link) => link.href)).toContain('https://drupal.test/jsonapi/node/recipe/r-2')
      // A sorted list still leaves it out before it pages, so there is nothing to name.
      expect((await get(debug, '/jsonapi/node/recipe?sort=title&page[limit]=1')).body.meta).toBeUndefined()
    })

    it('keeps the place of configuration it reads into a visitor\'s page and only then refuses', async () => {
      const site = (access: Record<string, unknown>, debug = false) => createDrupal({ ...dump, manifest: { ...dump.manifest, drupal: { ...dump.manifest.drupal, core: '11.5.1' } }, access: { en: { 'node_type--node_type': access } } }, { baseUrl: 'https://drupal.test', jsonapi: { debug } })
      // As Umami's block list holds a place for a Views block no user may view.
      const late = await get(site({ visible: ['nt-recipe'], omitted: ['nt-page'] }), '/jsonapi/node_type/node_type?page[limit]=1')
      expect(ids(late.body)).toEqual([])
      expect((late.body as { links?: { next?: unknown } }).links?.next).toBeDefined()
      const named = (await get(site({ visible: ['nt-recipe'], omitted: ['nt-page'] }, true), '/jsonapi/node_type/node_type?page[limit]=1')).body.meta!.omitted as { links: Record<string, { href: string }> }
      expect(Object.values(named.links).map((link) => link.href)).toContain('https://drupal.test/jsonapi/node_type/node_type/nt-page')
      // The administrator's permission lets every entity through to the page, even one no user may view.
      const admin = site({ phantom: ['nt-page'] })
      const response = await admin.fetch('https://drupal.test/jsonapi/node_type/node_type?page%5Blimit%5D=1', { headers: { authorization: `Bearer ${admin.tokenFor('admin').access}` } })
      expect(((await response.json()) as { data: unknown[] }).data).toEqual([])
    })

    it('leaves content out of the query where the site named none it omits, as an entity type with a query access handler does', async () => {
      // As Commerce's stores do for a visitor without permission to view them.
      const site = (access: Record<string, unknown>, recorded = true) => createDrupal({ ...dump, manifest: { ...dump.manifest, drupal: { ...dump.manifest.drupal, core: '11.5.1', ...(recorded ? { jsonapiDebug: true as const } : {}) } }, access: { en: { 'node--recipe': access } } }, { baseUrl: 'https://drupal.test', jsonapi: { debug: true } })
      const queried = (await get(site({ visible: ['r-3'] }), '/jsonapi/node/recipe?page[limit]=1')).body
      expect(ids(queried)).toEqual(['r-3'])
      expect(queried.meta).toBeUndefined()
      // One named shows the type is read before its access is checked, and a build that could not read the names says nothing.
      for (const read of [site({ visible: ['r-3'], omitted: ['r-1', 'r-2'] }), site({ visible: ['r-3'] }, false)]) {
        const { body } = await get(read, '/jsonapi/node/recipe?page[limit]=1')
        expect(ids(body)).toEqual([])
        expect(body.meta?.omitted).toBeDefined()
      }
      // A signed-in reader has the administrator's view.
      const signed = site({ visible: ['r-3'] })
      const response = await signed.fetch('https://drupal.test/jsonapi/node/recipe', { headers: { authorization: `Bearer ${signed.tokenFor('admin').access}` } })
      expect(ids(await response.json() as { data: Array<{ id: string }> })).toHaveLength(3)
    })

    it('holds for each release line that has the fix, and not before it', async () => {
      const quiet = async (core: string) => (await get(on(core), '/jsonapi/node/recipe')).body.meta === undefined
      for (const core of ['10.6.24', '11.4.15', '11.5.1', '11.6.0', '12.0.1', '12.1.0', '13.0.0']) expect(await quiet(core), core).toBe(true)
      for (const core of ['10.6.23', '11.3.9', '11.4.14', '11.5.0', '12.0.0']) expect(await quiet(core), core).toBe(false)
    })
  })
})

describe('a sort over translations', () => {
  const titles = ['Zebra', 'Yak', 'Aardvark']
  const translated = dump.resources.en!['node--recipe']!.map((recipe, index) => ({ ...recipe, attributes: { ...recipe.attributes, title: titles[index] } }))
  const multilingual = createDrupal({ ...dump, resources: { ...dump.resources, es: { ...dump.resources.en, 'node--recipe': translated } } }, { baseUrl: 'https://drupal.test' })
  const ids = async (path: string) => ((await (await multilingual.fetch(`https://drupal.test${path}`)).json()) as { data: Array<{ id: string }> }).data.map((recipe) => recipe.id)

  // English: Deep mediterranean quiche, Borscht, Fiery chili. Spanish: Zebra, Yak, Aardvark.
  it('ascending, reads the lowest value of any translation, in every language', async () => {
    expect(await ids('/jsonapi/node/recipe?sort=title')).toEqual(['r-3', 'r-2', 'r-1'])
    expect(await ids('/es/jsonapi/node/recipe?sort=title')).toEqual(['r-3', 'r-2', 'r-1'])
  })

  it('descending, reads the highest', async () => {
    expect(await ids('/jsonapi/node/recipe?sort=-title')).toEqual(['r-1', 'r-2', 'r-3'])
    expect(await ids('/es/jsonapi/node/recipe?sort=-title')).toEqual(['r-1', 'r-2', 'r-3'])
  })
})

describe('a base URL and path with trailing slashes', () => {
  it('reads as one without, at any length', async () => {
    const trimmed = createDrupal(dump, { baseUrl: `https://drupal.test${'/'.repeat(100000)}`, basePath: '/jsonapi///' })
    const response = await trimmed.fetch('https://drupal.test/jsonapi/node/page/p-1')
    expect(response.status).toBe(200)
    expect(((await response.json()) as { links: { self: { href: string } } }).links.self.href).toBe('https://drupal.test/jsonapi/node/page/p-1')
  })
})

describe('a base URL set after the engine is made', () => {
  it('names the new origin in every link from then on, as a server that bound its port asks', async () => {
    const moved = createDrupal(dump, { baseUrl: 'https://drupal.test' })
    moved.rebase('http://127.0.0.1:4321///')
    const response = await moved.fetch('http://127.0.0.1:4321/jsonapi')
    const text = await response.text()
    expect((JSON.parse(text) as Document).links!['node--page']).toEqual({ href: 'http://127.0.0.1:4321/jsonapi/node/page' })
    expect(text).not.toContain('https://drupal.test')
    expect(text).not.toContain(ORIGIN)
  })
})

describe('what the first review found', () => {
  const hidden = createDrupal({ ...dump, access: { en: { 'node--page': { hidden: ['field_secret'] }, 'file--file': { forbidden: true } } } }, { baseUrl: 'https://drupal.test' })
  const read = async (drupal: ReturnType<typeof createDrupal>, path: string) => { const response = await drupal.fetch(`https://drupal.test${path}`); const text = await response.text(); return { status: response.status, body: text.startsWith('<') ? { meta: { html: text } } : JSON.parse(text) as Document } }

  it('keeps a query from reaching the prototype', async () => {
    expect((await get('/jsonapi/node/page?__proto__[page][limit]=1')).status).toBe(200)
    expect(({} as { page?: unknown }).page).toBeUndefined()
    expect(ids((await get('/jsonapi/node/page')).body)).toEqual(['p-1', 'p-2'])
  })

  it('answers a HEAD with no body, applies init to a Request, and takes a base path with a trailing slash', async () => {
    const head = await drupal.fetch('https://drupal.test/jsonapi/node/page/p-1', { method: 'HEAD' })
    expect(head.status).toBe(200)
    expect(await head.text()).toBe('')
    const viaRequest = await drupal.fetch(new Request('https://drupal.test/jsonapi/node/page/p-1'), { method: 'HEAD' })
    expect(await viaRequest.text()).toBe('')
    const slashed = createDrupal(dump, { baseUrl: 'https://drupal.test', basePath: '/jsonapi/' })
    expect((await read(slashed, '/jsonapi/node/page/p-1')).status).toBe(200)
  })

  it('lists an untranslated resource in its default language, and includes a resource once', async () => {
    expect(ids((await get('/es/jsonapi/node/recipe')).body)).toEqual(['r-1', 'r-2', 'r-3'])
    expect(((await get('/es/jsonapi/node/recipe')).body.data as Resource[])[0]!.attributes!.title).toBe('Quiche mediterráneo profundo')
    const { body } = await get('/jsonapi/node/recipe?include=field_related')
    expect(body.included).toBeUndefined()
  })

  it('refuses an include that Drupal cannot walk, in its words, on each kind of document', async () => {
    const refusal = async (path: string) => {
      const { status, body } = await get(path)
      return [status, body.errors?.[0]?.detail]
    }
    const names = 'Possible values: field_media_image, uid.'
    expect(await refusal('/jsonapi/media/image/m-1?include=nope')).toEqual([400, `\`nope\` is not a valid relationship field name. ${names}`])
    // An attribute is no relationship, and one bad path of several is enough.
    expect(await refusal('/jsonapi/media/image?include=uid, name')).toEqual([400, `\`name\` is not a valid relationship field name. ${names}`])
    expect(await refusal('/jsonapi/node/recipe/r-1/field_media_image?include=nope')).toEqual([400, `\`nope\` is not a valid relationship field name. ${names}`])
    expect(await refusal('/jsonapi/media/image/m-1/relationships/uid?include=nope')).toEqual([400, `\`nope\` is not a valid relationship field name. ${names}`])
    expect(await refusal('/jsonapi/media/image/m-1?include=field_media_image.nope')).toEqual([400, '`field_media_image.nope` is not a valid include path. `nope` is not a valid relationship field name. Possible values: uid.'])
    expect(await refusal('/jsonapi/block/block?include=nope')).toEqual([400, '`nope` is not a valid relationship field name.'])
    expect(await refusal('/jsonapi/media/image/m-1?include=uid,')).toEqual([400, 'Empty include path.'])
    expect(await refusal('/jsonapi/media/image/m-1?include=uid.')).toEqual([400, '`uid.` is not a valid include path. Empty include path.'])
    // Drupal checks the paths on what the document holds, so an empty list takes any.
    expect((await refusal('/jsonapi/media/image?filter[name]=zzz&include=nope'))[0]).toBe(200)
    expect((await refusal('/jsonapi/media/image/m-1?include='))[0]).toBe(200)
    // PHP takes the string `0` for empty, as a whole include and as a step of one.
    expect((await refusal('/jsonapi/media/image/m-1?include=0'))[0]).toBe(200)
    expect(await refusal('/jsonapi/media/image/m-1?include=uid.0')).toEqual([400, '`uid.0` is not a valid include path. Empty include path.'])
  })

  it('follows an include to the types a field may name, not only the ones it names', async () => {
    const page = { ...dump.resources.en!['node--page']![0]!, relationships: { field_parent: { data: null } } }
    const asked = async (bundles?: Record<string, string> | null) => {
      const config: Record<string, Resource[]> = bundles === undefined ? {} : {
        'field_config--field_config': [{ type: 'field_config--field_config', id: 'fc-related', attributes: { field_name: 'field_related', entity_type: 'node', bundle: 'recipe', field_type: 'entity_reference', settings: { handler: 'default:node', handler_settings: { target_bundles: bundles } } } }],
        'field_storage_config--field_storage_config': [{ type: 'field_storage_config--field_storage_config', id: 'fs-related', attributes: { field_name: 'field_related', entity_type: 'node', settings: { target_type: 'node' } } }],
      }
      const built = createDrupal({ ...dump, resources: { ...dump.resources, en: { ...dump.resources.en, 'node--page': [page], ...config } } }, { baseUrl: 'https://drupal.test' })
      const statuses = []
      for (const field of ['field_parent', 'field_tags', 'nope']) statuses.push((await read(built, `/jsonapi/node/recipe/r-2?include=field_related.${field}`)).status)
      return statuses
    }
    // Every recorded reference is to a recipe, and only a page has the parent.
    expect(await asked({ page: 'page', recipe: 'recipe' })).toEqual([200, 200, 400])
    expect(await asked({ recipe: 'recipe' })).toEqual([400, 200, 400])
    expect(await asked({ page: 'page' })).toEqual([200, 400, 400])
    // With no bundles chosen Drupal allows them all, and with no settings recorded nothing narrows them.
    expect(await asked(null)).toEqual([200, 200, 400])
    expect(await asked()).toEqual([200, 200, 400])
    // A bundle the recording has nothing of may have any field.
    expect(await asked({ recipe: 'recipe', article: 'article' })).toEqual([200, 200, 200])
  })

  it('takes an include that the recording knows of and shows on no resource', async () => {
    const recorded = createDrupal({ ...dump, hiddenFields: { 'media--image': { visitor: { field_private: { state: 'refused' } } } } }, { baseUrl: 'https://drupal.test' })
    expect((await read(recorded, '/jsonapi/media/image/m-1?include=field_private')).status).toBe(200)
    expect((await read(recorded, '/jsonapi/media/image/m-1?include=field_other')).status).toBe(400)
  })

  it('refuses an include of a field that the recording knows for an attribute', async () => {
    const visitor: Record<string, HiddenField> = {
      name: { state: 'refused' },
      field_text: { state: 'empty' },
      field_link: { state: 'incomplete', specifiers: ['uri', 'title'] },
      field_tags: { state: 'incomplete', specifiers: ['id', 'meta.drupal_internal__target_id'] },
    }
    const recorded = createDrupal({ ...dump, hiddenFields: { 'media--image': { visitor } } }, { baseUrl: 'https://drupal.test' })
    for (const [field, status] of [['name', 400], ['field_text', 400], ['field_link', 400], ['field_tags', 200]] as const) {
      expect((await read(recorded, `/jsonapi/media/image/m-1?include=${field}`)).status, field).toBe(status)
    }
  })

  it('checks a long include once for each type it reaches, whether it is taken or refused', () => {
    const relations = { relationships: vi.fn(() => ['field_a']), unseen: () => false, targets: (type: string) => new Set(type === 'node--a' ? ['node--a', 'node--b'] : ['node--b', 'node--a']) }
    const path = Array.from({ length: 40 }, () => 'field_a').join('.')
    expect(checkInclude(relations, ['node--a'], [path])).toBeUndefined()
    const names = (type: string) => ['field_a', `field_${type.slice(-1)}_more`]
    const refused = checkInclude({ ...relations, relationships: names }, ['node--a'], [`${path}.nope`])
    expect(refused).toMatchObject({ status: 400, detail: expect.stringContaining('`nope` is not a valid relationship field name.') })
    expect(refused!.detail.length).toBeLessThan(12_000)
    expect(relations.relationships.mock.calls.length).toBeLessThan(5)
  })

  it('takes an include of any length', async () => {
    // Two pages that lead to each other, so the path never ends, and one that leads nowhere.
    const page = (id: string, to: string | null): Resource => ({ type: 'node--page', id, attributes: {}, relationships: { a: { data: to ? { type: 'node--page', id: to } : null } } })
    const looped = createDrupal({ ...dump, resources: { ...dump.resources, en: { ...dump.resources.en, 'node--page': [page('p-1', 'p-2'), page('p-2', 'p-1'), page('p-3', null)] } } }, { baseUrl: 'https://drupal.test' })
    const path = Array<string>(20_000).fill('a').join('.')
    const ask = (id: string, include: string) => looped.handle('GET', `https://drupal.test/jsonapi/node/page/${id}?include=${include}`)
    expect(ask('p-3', path).status).toBe(200)
    expect((ask('p-1', path).body as Document).included!.map((resource) => resource.id)).toEqual(['p-2'])
    expect(ask('p-1', `${path}.nope`).status).toBe(400)
  })

  it('walks no hidden relationship, omits a forbidden target, and refuses the hidden relationship\'s route', async () => {
    const included = await read(hidden, '/jsonapi/node/page/p-1?include=field_secret')
    expect(included.status).toBe(200)
    expect(included.body.included).toBeUndefined()
    const related = await read(hidden, '/jsonapi/node/page/p-1/field_secret')
    expect(related.status).toBe(403)
    expect(related.body.errors![0]!.detail).toBe('The current user is not allowed to view this relationship.')
    const media = await read(hidden, '/jsonapi/media/image/m-1?include=field_media_image')
    expect(media.body.included).toBeUndefined()
    expect(Object.keys((media.body.meta as { omitted: { links: object } }).omitted.links).some((key) => key.startsWith('item--'))).toBe(true)
  })

  it('answers a path of many slashes at once, as a backtracking regular expression would not', () => {
    const started = Date.now()
    expect(drupal.handle('GET', `https://drupal.test/jsonapi${'/'.repeat(100000)}x`).status).toBe(404)
    expect(Date.now() - started).toBeLessThan(1000)
  })

  it('refuses extra path segments, a filter on a field the type lacks, and a group named @root', async () => {
    expect((await get('/jsonapi/node/recipe/r-1/uid/extra')).status).toBe(404)
    const unknown = await get('/jsonapi/node/page?filter[nope]=1')
    expect(unknown.status).toBe(400)
    expect(unknown.body.errors![0]!.detail).toBe('Invalid nested filtering. The field `nope`, given in the path `nope`, does not exist.')
    // As Drupal answers it, recorded in the contact-storage overlay: the sorted query as `via`, and no `source`.
    const sorted = await get('/jsonapi/node/page?filter[nope]=1&fields[node--page]=title')
    expect(sorted.body.errors![0]!.links!.via!.href).toBe('https://drupal.test/jsonapi/node/page?fields%5Bnode--page%5D=title&filter%5Bnope%5D=1')
    expect(sorted.body.errors![0]).not.toHaveProperty('source')
    expect((await get('/jsonapi/node/page?filter[@root][group][conjunction]=OR')).status).toBe(400)
  })

  it('compares a string field as text, and negates only a present value', async () => {
    expect(ids((await get('/jsonapi/node/page?filter[field_code]=1')).body)).toEqual([])
    expect(ids((await get('/jsonapi/node/page?filter[field_code]=01')).body)).toEqual(['p-1'])
    expect(ids((await get('/jsonapi/node/recipe?filter[field_cooking_time]=30')).body)).toEqual(['r-1'])
    expect(ids((await get('/jsonapi/node/page?filter[b][condition][path]=body.value&filter[b][condition][operator]=%3C%3E&filter[b][condition][value]=nope')).body)).toEqual(['p-1'])
  })

  it('refuses a filter on a field the visitor may not read, as Drupal\'s filter access does', async () => {
    const guarded = createDrupal({ ...dump, access: { en: { 'node--page': { hidden: ['field_code'] } } } }, { baseUrl: 'https://drupal.test' })
    const refused = await read(guarded, '/jsonapi/node/page?filter[field_code]=01')
    expect(refused.status).toBe(403)
    expect(refused.body.errors![0]!.detail).toBe('The current user is not authorized to filter by the `field_code` field, given in the path `field_code`.')
    expect((refused.body.errors![0]!.links as { via: { href: string } }).via.href).toBe('https://drupal.test/jsonapi/node/page?filter%5Bfield_code%5D=01')
  })
})

describe('what the second review found', () => {
  it('answers a HEAD on a recorded route as its GET, with no body', async () => {
    const route = await drupal.fetch('https://drupal.test/router/translate-path?path=%2Fabout-umami', { method: 'HEAD' })
    expect(route.status).toBe(200)
    expect(await route.text()).toBe('')
    expect((await drupal.fetch('https://drupal.test/jsonapi/menu_items/main', { method: 'HEAD' })).status).toBe(200)
  })

  it('reads no inherited member as a relationship or a field', async () => {
    for (const name of ['__proto__', 'constructor', 'toString']) {
      expect((await get(`/jsonapi/node/page/p-1/${name}`)).status, name).toBe(404)
      expect((await get(`/jsonapi/node/page/p-1?include=${name}`)).status, name).toBe(400)
    }
    // `constructor` never reaches the filter, as the parser drops it; an inherited name it keeps is refused.
    expect((await get('/jsonapi/node/page?filter[toString]=1')).status).toBe(400)
  })

  it('drops a key deeper than any Drupal reads instead of recursing out of the stack', () => {
    expect(parseQuery(`a${'['.repeat(50000)}=1`)).toEqual({})
    expect(parseQuery('filter[x][condition][value][]=1')).toEqual({ filter: { x: { condition: { value: ['1'] } } } })
  })
})

/**
 * Umami detects the interface language from the account's own language before the URL prefix, and Drupal translates
 * configuration into the interface language and names it in `content-language`. Content follows the prefix.
 */
describe('the interface language', () => {
  const spanish = { ...user, id: 'u-es', attributes: { ...user.attributes, name: 'gregorio', drupal_internal__uid: 5, preferred_langcode: 'es' } }
  const english = { ...user, attributes: { ...user.attributes, preferred_langcode: 'en' } }
  const none = { ...user, id: 'u-none', attributes: { ...user.attributes, name: 'nobody', drupal_internal__uid: 6, preferred_langcode: '' } }
  const french = { ...user, id: 'u-fr', attributes: { ...user.attributes, name: 'amelie', drupal_internal__uid: 7, preferred_langcode: 'fr' } }
  const labelled = (prefix: string, label: string, name: string) => ({
    'field_config--field_config': [{ ...fieldConfigs[1]!, links: { self: { href: `${ORIGIN}${prefix}/jsonapi/field_config/field_config/fc-time` } }, attributes: { ...fieldConfigs[1]!.attributes, label } }],
    'node_type--node_type': [{ ...nodeTypes[1]!, links: { self: { href: `${ORIGIN}${prefix}/jsonapi/node_type/node_type/nt-recipe` } }, attributes: { ...nodeTypes[1]!.attributes, name } }],
  })
  const recipe = { ...recipes[0]!, relationships: { ...recipes[0]!.relationships, node_type: { data: { type: 'node_type--node_type', id: 'nt-recipe' } } } }
  const site = (methods?: string[], selected?: string) => createDrupal({
    ...dump,
    manifest: { ...dump.manifest, ...(methods ? { negotiation: { interface: methods, ...(selected ? { selected } : {}) } } : {}) },
    filters: { 'field_config--field_config': { config: true }, 'node_type--node_type': { config: true } },
    resources: {
      en: { ...dump.resources.en, ...labelled('', 'Cooking time', 'Recipe'), 'node--recipe': [recipe], 'user--user': [english, admin, spanish, none, french] },
      es: { ...labelled('/es', 'Tiempo de cocción', 'Receta'), 'node--recipe': [{ ...recipe, attributes: { ...recipe.attributes, langcode: 'es', title: 'Quiche mediterráneo profundo' } }] },
    },
  }, { baseUrl: 'https://drupal.test' })
  const umami = site(['language-user', 'language-url', 'language-selected'])
  const read = async (drupal: ReturnType<typeof createDrupal>, path: string, name?: string) => {
    const response = await drupal.fetch(`https://drupal.test${path}`, { headers: name ? { authorization: `Bearer ${drupal.tokenFor(name).access}` } : {} })
    return { language: response.headers.get('content-language'), body: await response.json() as Document }
  }
  const first = (document: Document): Resource => (Array.isArray(document.data) ? document.data[0] : document.data) as Resource

  it('answers a visitor in the language of the prefix', async () => {
    const { language, body } = await read(umami, '/es/jsonapi/field_config/field_config')
    expect(language).toBe('es')
    expect(first(body).attributes!.label).toBe('Tiempo de cocción')
  })

  it('answers configuration in the account\'s language under another prefix, with the prefix\'s links', async () => {
    const { language, body } = await read(umami, '/es/jsonapi/field_config/field_config', 'umami')
    expect(language).toBe('en')
    expect(first(body).attributes!.label).toBe('Cooking time')
    expect(first(body).links!.self).toEqual({ href: 'https://drupal.test/es/jsonapi/field_config/field_config/fc-time' })
    expect(first((await read(umami, '/es/jsonapi/node_type/node_type/nt-recipe', 'umami')).body).attributes!.name).toBe('Recipe')
    // Drupal filters configuration by its own text, which is English here.
    expect((await read(umami, '/es/jsonapi/node_type/node_type?filter[name]=Recipe', 'umami')).body.data).toHaveLength(1)
  })

  it('keeps content in the language of the prefix, and includes configuration in the account\'s', async () => {
    const { language, body } = await read(umami, '/es/jsonapi/node/recipe/r-1?include=node_type', 'umami')
    expect(language).toBe('en')
    expect(first(body).attributes!.title).toBe('Quiche mediterráneo profundo')
    expect(body.included![0]!.attributes!.name).toBe('Recipe')
    expect(first((await read(umami, '/es/jsonapi/node/recipe/r-1/node_type', 'umami')).body).attributes!.name).toBe('Recipe')
  })

  it('answers an account that prefers another language in it, under the default language\'s path', async () => {
    const { language, body } = await read(umami, '/jsonapi/field_config/field_config', 'gregorio')
    expect(language).toBe('es')
    expect(first(body).attributes!.label).toBe('Tiempo de cocción')
    expect(first(body).links!.self).toEqual({ href: 'https://drupal.test/jsonapi/field_config/field_config/fc-time' })
  })

  it('answers in the prefix\'s language for an account with no language, or one the site does not have', async () => {
    for (const name of ['nobody', 'amelie']) {
      const { language, body } = await read(umami, '/es/jsonapi/field_config/field_config', name)
      expect(language, name).toBe('es')
      expect(first(body).attributes!.label, name).toBe('Tiempo de cocción')
    }
  })

  it('answers a cookie session as it answers a token', async () => {
    const login = await umami.fetch('https://drupal.test/user/login?_format=json', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'umami', pass: 'secret' }) })
    const cookie = login.headers.get('set-cookie')!.split(';')[0]!
    const response = await umami.fetch('https://drupal.test/es/jsonapi/field_config/field_config', { headers: { cookie } })
    expect(response.headers.get('content-language')).toBe('en')
    expect(first(await response.json() as Document).attributes!.label).toBe('Cooking time')
  })

  it('keeps the prefix\'s text for configuration the account\'s language has no copy of', async () => {
    const block = { ...nodeTypes[1]!, type: 'block_content_type--block_content_type', id: 'bt-basic', links: { self: { href: 'https://drupal.test/jsonapi/block_content_type/block_content_type/bt-basic' } }, attributes: { label: 'Basic block' } }
    const extra = { ...nodeTypes[1]!, id: 'nt-page', links: { self: { href: 'https://drupal.test/es/jsonapi/node_type/node_type/nt-page' } }, attributes: { ...nodeTypes[1]!.attributes, name: 'Página' } }
    const drupal = createDrupal({
      ...dump,
      manifest: { ...dump.manifest, negotiation: { interface: ['language-user', 'language-url'] } },
      filters: { 'node_type--node_type': { config: true }, 'block_content_type--block_content_type': { config: true } },
      resources: {
        en: { ...dump.resources.en, ...labelled('', 'Cooking time', 'Recipe'), 'block_content_type--block_content_type': [block], 'user--user': [english, admin, spanish] },
        es: { 'node_type--node_type': [...labelled('/es', 'Tiempo de cocción', 'Receta')['node_type--node_type'], extra] },
      },
    }, { baseUrl: 'https://drupal.test' })
    // Spanish has no block types, so a Spanish account reads them as English holds them.
    expect(first((await read(drupal, '/jsonapi/block_content_type/block_content_type', 'gregorio')).body).attributes!.label).toBe('Basic block')
    // English has no copy of the Spanish-only node type, so an English account reads its Spanish text.
    const types = (await read(drupal, '/es/jsonapi/node_type/node_type', 'umami')).body.data as Resource[]
    expect(types.map((type) => type.attributes!.name)).toEqual(['Recipe', 'Página'])
  })

  it('answers in the selected language where the site ranks it first, and passes over one it does not have', async () => {
    const selected = await read(site(['language-selected', 'language-user', 'language-url'], 'es'), '/jsonapi/field_config/field_config', 'umami')
    expect(selected.language).toBe('es')
    expect(first(selected.body).attributes!.label).toBe('Tiempo de cocción')
    // Drupal finds no language for the method, and the next one decides.
    expect((await read(site(['language-selected', 'language-url'], 'fr'), '/es/jsonapi/field_config/field_config')).language).toBe('es')
    // Ranked last, it answers only what no method before it does.
    expect((await read(site(['language-url', 'language-selected'], 'es'), '/jsonapi/field_config/field_config')).language).toBe('es')
    expect((await read(site(['language-user', 'language-url', 'language-selected'], 'es'), '/jsonapi/field_config/field_config', 'umami')).language).toBe('en')
  })

  it('follows the prefix when the site ranks it above the account, or the dump does not say', async () => {
    for (const drupal of [site(['language-url', 'language-user', 'language-selected']), site()]) {
      const { language, body } = await read(drupal, '/es/jsonapi/field_config/field_config', 'umami')
      expect(language).toBe('es')
      expect(first(body).attributes!.label).toBe('Tiempo de cocción')
    }
  })
})
