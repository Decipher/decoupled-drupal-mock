/** What a recording learns of a resource that Drupal names and gives to nobody, from the filters that matched it. */

import { join } from 'node:path'
import { createDrupal } from 'decoupled-drupal-mock'
import { loadDump } from 'decoupled-drupal-mock/node'
import { afterEach, describe, expect, it } from 'vitest'
import { omissionsOf } from '../src/sanitize/omissions'
import { omitted, recordSiteOf, row } from './sanitize-site'
import type { Site } from './sanitize-site'
import { closeServers } from './serve'

afterEach(closeServers)

const SHUT = '/jsonapi/block/block/shut'
const open = row('block--block', 'open', { drupal_internal__id: 'open', status: true, theme: 'north', weight: 3, settings: { provider: 'core', tags: [{ name: 'x' }] }, dependencies: {} }, { owner: { data: null } })

/** A site with a block that nobody reads, where each of some requests has an answer that names it. */
const siteWith = (requests: string[], names: string[] = [SHUT]): Site => ({
  types: { 'block--block': [open], 'node--page': [row('node--page', 'a', { title: 'a', field_contact_email: 'a@site.test' })] },
  config: ['block--block'],
  omits: { 'block--block': ['shut'], 'node--page': ['draft'] },
  more: Object.fromEntries(requests.map((path) => [path, { body: { data: [], meta: omitted(...names) } }])),
})
const run = async (requests: string[], config: Record<string, unknown> = {}, options: Parameters<typeof recordSiteOf>[2] = {}, names?: string[]) => {
  const recording = await recordSiteOf(siteWith(requests, names), { drupal: { core: '11.0.0', profile: 'minimal', modules: {}, jsonapiDebug: true }, ...config }, { requests, ...options })
  expect(recording.code, recording.out.join('\n')).toBe(0)
  return recording
}
const at = (query: string, prefix = ''): string => `${prefix}/jsonapi/block/block?${query}`
const long = (name: string, path: string, value: string, more = ''): string => `filter[${name}][condition][path]=${path}&filter[${name}][condition][value]=${value}${more}`
const shutIn = (recording: Awaited<ReturnType<typeof run>>, langcode?: string) => recording.resources('block--block', langcode)!.find(({ id }) => id === 'shut')

describe('a resource that Drupal names in a filtered list', () => {
  it.each([['a visitor', true], ['an administrator', false]])('gets the values it was filtered by, as %s reads the site', async (_, visitor) => {
    const recording = await run([at('filter[status]=1'), at('filter[theme]=north')], {}, { visitor })
    expect(shutIn(recording)).toEqual({ type: 'block--block', id: 'shut', attributes: { status: true, theme: 'north' } })
    expect(recording.out).toContain('  block--block: 2 values learned of 1 omitted, from the filters of recorded requests that matched')
  })

  it('is named by the mock for the same filter and for another by the same value, and for no other value', async () => {
    const { folder } = await run([at('filter[theme]=north'), at('filter[status]=1')], {}, { visitor: true })
    const drupal = createDrupal(loadDump(join(folder, 'dump')), { baseUrl: 'https://drupal.test', jsonapi: { debug: true } })
    const named = (query: string) => omissionsOf(drupal.handle('GET', at(query)).body)
    expect(named('filter[theme]=north')).toEqual([`https://drupal.test${SHUT}`])
    expect(named(long('t', 'theme', 'north'))).toHaveLength(1)
    expect(named('filter[theme]=south')).toEqual([])
    expect(named('filter[status]=0')).toEqual([])
  })

  it.each([
    ['the long form, without an operator', long('t', 'theme', 'north'), { theme: 'north' }],
    ['the long form with `=`', long('t', 'theme', 'north', '&filter[t][condition][operator]=%3D'), { theme: 'north' }],
    ['a group of AND, below another', `filter[a][group][conjunction]=AND&filter[b][group][conjunction]=AND&filter[b][group][memberOf]=a&${long('t', 'theme', 'north', '&filter[t][condition][memberOf]=b')}`, { theme: 'north' }],
    ['a number', 'filter[weight]=7', { weight: 7 }],
    ['a word where others have a number', 'filter[weight]=heavy', { weight: 'heavy' }],
    ['a false', 'filter[status]=0', { status: false }],
    ['a field that no readable resource has', 'filter[region]=5', { region: '5' }],
    ['a property of an attribute', 'filter[settings.provider]=core', { settings: { provider: 'core' } }],
    ['a property in a list of an attribute', 'filter[settings.tags.name]=x', { settings: { tags: { name: 'x' } } }],
    ['two properties', 'filter[settings.provider]=core&filter[settings.label]=L', { settings: { provider: 'core', label: 'L' } }],
  ])('takes %s', async (_, query, attributes) => {
    expect(shutIn(await run([at(query)]))!.attributes).toEqual(attributes)
  })

  it('takes each value once, and both where two requests matched by different ones', async () => {
    expect(shutIn(await run([at('filter[theme]=north'), at(long('t', 'theme', 'north')), at('filter[theme]=NORTH'), at('filter[theme]=North')]))!.attributes).toEqual({ theme: ['north', 'NORTH', 'North'] })
  })

  it.each([
    ['another operator', long('t', 'theme', 'n', '&filter[t][condition][operator]=STARTS_WITH')],
    ['a group of OR', `filter[g][group][conjunction]=OR&${long('t', 'theme', 'north', '&filter[t][condition][memberOf]=g')}`],
    ['a group of AND below one of OR', `filter[o][group][conjunction]=OR&filter[g][group][conjunction]=AND&filter[g][group][memberOf]=o&${long('t', 'theme', 'north', '&filter[t][condition][memberOf]=g')}`],
    ['a group that is not there', long('t', 'theme', 'north', '&filter[t][condition][memberOf]=g')],
    ['groups in a circle', `filter[g][group][conjunction]=AND&filter[g][group][memberOf]=g&${long('t', 'theme', 'north', '&filter[t][condition][memberOf]=g')}`],
    ['a relationship', 'filter[owner]=1'],
    ['a path through a relationship', 'filter[owner.name]=x'],
    ['a path through a field that nothing tells of', 'filter[region.name]=x'],
    ['a place in a list', 'filter[settings.tags.0.name]=x'],
    ['the id', 'filter[id]=shut'],
    ['a list of values', 'filter[theme][value][]=north'],
    ['no filter', 'sort=theme'],
    ['a filter that cannot be read', 'filter[t][condition][value]=north'],
    // One that is named there can be what a relationship leads to, and not what the filter matched.
    ['an answer with more than the list in it', 'filter[theme]=north&include=owner'],
  ])('takes nothing from %s', async (_, query) => {
    expect(shutIn(await run([at(query)]))).toEqual({ type: 'block--block', id: 'shut' })
  })

  it('takes nothing from a list of another type, from a failure or for a resource that is read', async () => {
    const more = { '/jsonapi/node/page?filter[title]=x': { body: { data: [], meta: omitted(SHUT) } }, [at('filter[theme]=a')]: { status: 400, body: { meta: omitted(SHUT) } }, [at('filter[theme]=b')]: { body: { data: [], meta: omitted('/jsonapi/block/block/open', '/jsonapi/block/block/other', '/elsewhere/u') } } }
    const recording = await recordSiteOf({ ...siteWith([]), more }, { routes: Object.keys(more) })
    expect(recording.resources('block--block')).toEqual([open.resource, { type: 'block--block', id: 'shut' }])
    expect(recording.out.join()).not.toContain('learned')
  })

  it('learns from a route as from a request, and in the language that was asked', async () => {
    const recording = await recordSiteOf(siteWith([at('filter[theme]=north', '/es')], ['/es/jsonapi/block/block/shut']), { routes: [at('filter[theme]=north', '/es')] })
    expect(shutIn(recording, 'es')!.attributes).toEqual({ theme: 'north' })
    expect(shutIn(recording, 'en')!.attributes).toBeUndefined()
  })
})

describe('a value that was learned of a resource nobody reads', () => {
  const DRAFT = '/jsonapi/node/page/draft'
  const page = (query: string): string => `/jsonapi/node/page?${query}`
  const keep = { sanitize: { types: { 'node--page': 'keep' } } }

  it('goes with the resource where its type is not kept whole', async () => {
    const recording = await run([page('filter[title]=Hush')], {}, {}, [DRAFT])
    expect(recording.resources('node--page')!.map(({ id }) => id)).toEqual(['a'])
    expect(recording.everything()).not.toContain('Hush')
    const kept = await run([page('filter[title]=Hush')], keep, {}, [DRAFT])
    expect(kept.resources('node--page')!.at(-1)).toEqual({ type: 'node--page', id: 'draft', attributes: { title: 'Hush' } })
  })

  it('is none where the filter is by a field that is replaced, or by a value that is', async () => {
    const recording = await run([page('filter[field_contact_email]=hush@site.test'), page('filter[title]=a@site.test'), page('filter[langcode]=en')], keep, {}, [DRAFT])
    expect(recording.resources('node--page')!.at(-1)).toEqual({ type: 'node--page', id: 'draft', attributes: { langcode: 'en' } })
    expect(recording.reads().map(({ request }) => request)).toEqual([page('filter[langcode]=en')])
    expect(recording.everything()).not.toMatch(/hush@|a@site/)
    const none = await run([page('filter[field_contact_email]=hush@site.test')], keep, {}, [DRAFT])
    expect(none.resources('node--page')!.at(-1)).toEqual({ type: 'node--page', id: 'draft' })
    expect(none.out.join()).not.toContain('learned')
  })

  it('is kept as it is in a recording that is not sanitized', async () => {
    const recording = await run([page('filter[field_contact_email]=hush@site.test')], {}, { unsanitized: true }, [DRAFT])
    expect(recording.resources('node--page')!.at(-1)).toEqual({ type: 'node--page', id: 'draft', attributes: { field_contact_email: 'hush@site.test' } })
  })
})
