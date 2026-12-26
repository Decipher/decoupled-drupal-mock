import { describe, expect, it } from 'vitest'
import { createDrupal } from '../src'
import type { Document, Dump, Resource } from '../src'
import { createRoutes } from '../src/routes'
import { dump, ORIGIN } from './dump'

// Commerce API names its types and gives them paths of their own, in its ResourceTypeBuildSubscriber: the entity type
// loses `commerce_`, underscores become hyphens, and the path takes the plural. `commerce_product--physical` is
// `product--physical` at `products/physical`, `commerce_product_variation--default` is `product-variation--default` at
// `product-variations/default`, and `commerce_currency`, which has no bundle, is `currency` at `currencies`.
const link = (path: string) => ({ href: `${ORIGIN}${path}` })
const variation = (id: string, sku: string): Resource => ({
  type: 'product-variation--default',
  id,
  links: { self: link(`/jsonapi/product-variations/default/${id}`) },
  attributes: { sku, price: { number: '12.00', currency_code: 'USD' } },
  relationships: {},
})
const product: Resource = {
  type: 'product--physical',
  id: 'pr-1',
  links: { self: link('/jsonapi/products/physical/pr-1') },
  attributes: { title: 'Drupal Commerce Hoodie', status: true },
  relationships: { variations: { data: [{ type: 'product-variation--default', id: 'var-1' }, { type: 'product-variation--default', id: 'var-2' }], links: { related: link('/jsonapi/products/physical/pr-1/variations'), self: link('/jsonapi/products/physical/pr-1/relationships/variations') } } },
}
const currency: Resource = { type: 'currency', id: 'cur-1', links: { self: link('/jsonapi/currencies/cur-1') }, attributes: { currencyCode: 'USD', name: 'US Dollar' } }
const commerce = { 'product--physical': [product], 'product-variation--default': [variation('var-1', 'HOODIE-S'), variation('var-2', 'HOODIE-M')], currency: [currency] }
const indexed = (prefix: string) => ({ 'product--physical': link(`${prefix}/jsonapi/products/physical`), 'product-variation--default': link(`${prefix}/jsonapi/product-variations/default`), currency: link(`${prefix}/jsonapi/currencies`) })
const commerceDump: Dump = {
  ...dump,
  index: { en: { ...dump.index.en!, links: { ...dump.index.en!.links, ...indexed('') } }, es: { ...dump.index.es!, links: { ...dump.index.es!.links, ...indexed('/es') } } },
  resources: { ...dump.resources, en: { ...dump.resources.en, ...commerce } },
  // A visitor may not read the second variation, which an answer before the fix for SA-CORE-2026-020 names.
  access: { ...dump.access, en: { ...dump.access?.en, 'product-variation--default': { visible: ['var-1'] } } },
}

const drupal = createDrupal(commerceDump, { baseUrl: 'https://drupal.test' })
const get = async (path: string): Promise<{ status: number, body: Document, text: string }> => {
  const response = await drupal.fetch(`https://drupal.test${path}`)
  const text = await response.text()
  return { status: response.status, text, body: text.startsWith('<') ? {} : JSON.parse(text) as Document }
}

describe('a type whose path is not its name', () => {
  it('answers its collection at the path the index gives', async () => {
    const { status, body } = await get('/jsonapi/products/physical')
    expect(status).toBe(200)
    expect((body.data as Resource[]).map((resource) => resource.id)).toEqual(['pr-1'])
    expect(body.links!.self).toEqual({ href: 'https://drupal.test/jsonapi/products/physical' })
  })

  it('answers a resource there, with what it includes', async () => {
    const { status, body } = await get('/jsonapi/products/physical/pr-1?include=variations')
    expect(status).toBe(200)
    expect((body.data as Resource).links!.self!.href).toBe('https://drupal.test/jsonapi/products/physical/pr-1')
    expect(body.included!.map((resource) => resource.id)).toEqual(['var-1'])
  })

  it('names a resource it leaves out by that resource\'s own path', async () => {
    const { body } = await get('/jsonapi/products/physical/pr-1?include=variations')
    const omitted = (body.meta!.omitted as { links: Record<string, { href: string }> }).links
    expect(Object.values(omitted).map((item) => item.href)).toContain('https://drupal.test/jsonapi/product-variations/default/var-2')
  })

  it('answers the related resources and the relationship under the same path', async () => {
    const related = await get('/jsonapi/products/physical/pr-1/variations')
    expect(related.status).toBe(200)
    expect((related.body.data as Resource[]).map((resource) => resource.id)).toEqual(['var-1'])
    const relationship = await get('/jsonapi/products/physical/pr-1/relationships/variations')
    expect(relationship.status).toBe(200)
    expect(relationship.body.links).toEqual({ related: { href: 'https://drupal.test/jsonapi/products/physical/pr-1/variations' }, self: { href: 'https://drupal.test/jsonapi/products/physical/pr-1/relationships/variations' } })
  })

  it('answers under a language prefix', async () => {
    const { status, body } = await get('/es/jsonapi/products/physical')
    expect(status).toBe(200)
    expect(body.links!.self).toEqual({ href: 'https://drupal.test/es/jsonapi/products/physical' })
  })

  it('names the route by the type and the path in its 404 for a resource it does not have', async () => {
    const { status, body } = await get('/jsonapi/products/physical/nowhere')
    expect(status).toBe(404)
    expect(body.errors![0]!.detail).toBe('The "entity" parameter was not converted for the path "/jsonapi/products/physical/{entity}" (route name: "jsonapi.product--physical.individual")')
  })

  it('is no route at the path its name would make', async () => {
    const { status, text } = await get('/jsonapi/product/physical')
    expect(status).toBe(404)
    expect(text).toContain('<h1>Page not found</h1>')
    expect((await get('/jsonapi/product-variation/default/var-1')).status).toBe(404)
  })

  it('still answers a type the index does not list at its name\'s path', async () => {
    expect((await get('/jsonapi/taxonomy_term/tags')).status).toBe(200)
  })
})

describe('a type with no bundle in its name', () => {
  it('answers its collection and a resource at a path of one segment', async () => {
    const collection = await get('/jsonapi/currencies')
    expect(collection.status).toBe(200)
    expect((collection.body.data as Resource[]).map((resource) => resource.id)).toEqual(['cur-1'])
    const individual = await get('/jsonapi/currencies/cur-1')
    expect(individual.status).toBe(200)
    expect((individual.body.data as Resource).type).toBe('currency')
  })

  it('answers a 404 that names the one segment', async () => {
    const { status, body } = await get('/jsonapi/currencies/nowhere')
    expect(status).toBe(404)
    expect(body.errors![0]!.detail).toBe('The "entity" parameter was not converted for the path "/jsonapi/currencies/{entity}" (route name: "jsonapi.currency.individual")')
  })

  it('applies a fieldset by the type\'s name', async () => {
    const { body } = await get('/jsonapi/currencies/cur-1?fields[currency]=name')
    expect((body.data as Resource).attributes).toEqual({ name: 'US Dollar' })
  })

  it('refuses a write to it as a type the mock does not write', async () => {
    const token = drupal.tokenFor('admin').access
    const response = await drupal.fetch('https://drupal.test/jsonapi/currencies', { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/vnd.api+json' }, body: JSON.stringify({ data: { type: 'currency', attributes: { name: 'Euro' } } }) })
    expect(response.status).toBe(405)
  })

  // Drupal 11.5.1 with Commerce API 1.0.0-rc8 answers each of these the same way.
  it('answers a write to a path that is no route with a 404', async () => {
    const token = drupal.tokenFor('admin').access
    const post = async (path: string) => (await drupal.fetch(`https://drupal.test/jsonapi/${path}`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/vnd.api+json' }, body: '{"data":{"type":"currency"}}' })).status
    expect(await post('currencies/cur-1')).toBe(405)
    expect(await post('currencies/cur-1/not-a-relationship/extra')).toBe(404)
    expect(await post('currencies/cur-1/relationships/extra')).toBe(404)
  })
})

describe('the paths read from an index', () => {
  it('are each link\'s path past the index\'s own, whatever prefix the default language has', () => {
    const routes = createRoutes({ links: { self: { href: 'https://drupal.invalid/en/jsonapi' }, 'product--physical': { href: 'https://drupal.invalid/en/jsonapi/products/physical' }, 'node--page': { href: 'https://drupal.invalid/en/jsonapi/node/page' } } })
    expect(routes.pathOf('product--physical')).toBe('products/physical')
    expect(routes.match(['products', 'physical', 'pr-1'])).toEqual({ type: 'product--physical', length: 2 })
    expect(routes.match(['node', 'page'])).toEqual({ type: 'node--page', length: 2 })
  })

  it('fall back to the type\'s name where the index names no path, or there is no index', () => {
    const routes = createRoutes(undefined)
    expect(routes.pathOf('node--page')).toBe('node/page')
    expect(routes.match(['node', 'page', 'p-1'])).toEqual({ type: 'node--page', length: 2 })
    expect(routes.match(['node'])).toBeUndefined()
    expect(routes.match([])).toBeUndefined()
  })

  it('pass over a link that is not under the index, or has no address', () => {
    const routes = createRoutes({ links: { self: { href: 'https://drupal.invalid/jsonapi' }, 'node--page': { href: 'https://elsewhere.invalid/other/node/page' }, 'node--recipe': null, 'media--image': { href: 'https://[' } } })
    expect(routes.pathOf('node--page')).toBe('node/page')
    expect(routes.pathOf('media--image')).toBe('media/image')
    expect(routes.match(['node', 'recipe'])).toEqual({ type: 'node--recipe', length: 2 })
  })
})
