import { afterEach, describe, expect, it } from 'vitest'
import type { Resource } from 'decoupled-drupal-mock'
import { DEFAULTS } from '../src/sanitize/defaults'
import { createOriginals, vocabularyOf } from '../src/sanitize/originals'
import type { Sorted } from '../src/sanitize/originals'
import { createPolicy } from '../src/sanitize/policy'
import type { Kind, SanitizeRules } from '../src/sanitize/policy'
import { replaceValues } from '../src/sanitize/replace'
import { createSweeper } from '../src/sanitize/sweep'
import type { Sweeper } from '../src/sanitize/sweep'
import { routeFamily } from '../src/sanitize/sweep-body'
import { closeServers } from './serve'
import { recordSiteOf, resource, row } from './sanitize-site'
import type { Row, Site } from './sanitize-site'

afterEach(closeServers)

const isConfig = ({ attributes }: Resource): boolean => Object.hasOwn(attributes ?? {}, 'dependencies')

/** Replaces the values of some resources, and sorts the originals. */
const sortedOf = (resources: Resource[], rules: SanitizeRules = {}, storage?: string): Sorted => {
  const originals = createOriginals()
  for (const given of resources) {
    const kind: Kind | undefined = given.type === 'user--user' ? 'user' : given.type.startsWith('comment--') ? 'comment' : undefined
    const { changes } = replaceValues(given, { policy: createPolicy(rules, DEFAULTS), kindOf: () => kind, keyOf: ({ id }) => id, isConfig, storageOf: () => storage })
    originals.add(given, changes, kind === 'user')
  }
  return originals.sorted(vocabularyOf(resources, isConfig))
}
const user = (id: string, attributes: Record<string, unknown>): Resource => resource('user--user', id, attributes)
const sweeperOf = (resources: Resource[]): Sweeper => createSweeper(sortedOf(resources))
const names = (sorted: Sorted): string[] => sorted.sought.map(({ text }) => text)

describe('which originals are looked for', () => {
  it.each(['Sam Planted', 'greenhouse', 'sam.planted', 'sam_planted', 'Zoë Müller'])('has the name %s', (name) => {
    expect(names(sortedOf([user('1', { name })]))).toEqual([name])
  })

  it.each([['Al', 'short'], ['Sammy', 'short'], ['editor', 'common'], ['Administrator', 'common']] as const)('has not the name %s, which is too %s', (name, reason) => {
    expect(sortedOf([user('1', { name })])).toEqual({ sought: [], passed: [name], counts: { short: 0, common: 0, [reason]: 1 } })
  })

  it.each(['harvest', 'Harvest Festival', 'field-crew', 'newsroom', 'planters'])('has not the name %s, which the site uses for something else', (name) => {
    const theme = resource('block--block', 'b', { dependencies: { theme: ['harvest'] }, settings: { label: 'Harvest festival', class: 'the field-crew block', newsroom: 1 } })
    expect(names(sortedOf([theme, resource('node--page', 'p', { field_planters: 1 }), user('1', { name })]))).toEqual([])
  })

  it('has a name of two words, although configuration has each of them', () => {
    const view = resource('view--view', 'v', { dependencies: {}, label: 'Planted by Sam' })
    expect(names(sortedOf([view, user('1', { name: 'Sam Planted' })]))).toEqual(['Sam Planted'])
  })

  it('has an address, a number and a line of text from any field', () => {
    const fields = { mail: 'sam@planted.test', field_phone: '0491570156', field_site: 'https://planted.test/sam', field_about: { value: 'Grows planted beans', format: 'plain', processed: '<p>Grows planted beans</p>' } }
    expect(names(sortedOf([user('1', fields)]))).toEqual(['sam@planted.test', '0491570156', 'https://planted.test/sam', 'Grows planted beans', '<p>Grows planted beans</p>'])
  })

  it('has no choice from a list, date, reference, time zone or time of a sign-in', () => {
    const fields = { field_country: 'Germany', field_born: '1980-02-01', field_link: 'internal:/node/12', field_ref: '0a1b2c3d-0a1b-4a1b-8a1b-0a1b2c3d4e5f', timezone: 'Europe/Berlin', access: '2024-01-01T10:00:00+00:00' }
    expect(sortedOf([user('1', fields)])).toEqual({ sought: [], passed: [], counts: { short: 0, common: 4 } })
  })

  it('has nothing of a metatag, which repeats the name of the site', () => {
    expect(names(sortedOf([user('1', { metatag: [{ tag: 'meta', attributes: { content: 'Bean Growers 2000' } }] })]))).toEqual([])
  })

  it('has nothing that several resources hold, apart from a name', () => {
    const both = { field_job: 'Head gardener', name: 'Sam Planted' }
    expect(names(sortedOf([user('1', both), user('2', both)]))).toEqual(['Sam Planted'])
    expect(names(sortedOf([user('1', both), user('1', both)]))).toEqual(['Head gardener', 'Sam Planted'])
  })

  it('has the street of a postal address and not the town', () => {
    const node = resource('node--office', '1', { field_place: { address_line1: '12 Planted Road', locality: 'Bean Valley', postal_code: 'BV1 2AB', country_code: 'GB' } })
    expect(names(sortedOf([node], {}, 'address'))).toEqual(['12 Planted Road'])
  })

  it('has a secret of configuration, unless it is one word', () => {
    const service = (token: string): Resource => resource('acme--acme', '1', { dependencies: {}, api_token: token })
    expect(names(sortedOf([service('a1-b2-c3-d4')]))).toEqual(['a1-b2-c3-d4'])
    expect(names(sortedOf([service('disabled')]))).toEqual([])
  })

  it('has no value that is the same as a made-up one', () => {
    expect(names(sortedOf([user('12', { name: 'Sam Planted', mail: 'sam@planted.test' }), user('3', { name: 'user-12', mail: 'user-12@example.com' })]))).toEqual(['Sam Planted', 'sam@planted.test'])
  })

  it('takes the replacement of the account where others hold the value too', () => {
    const comment = resource('comment--comment', '5', { name: 'Sam Planted' })
    for (const resources of [[comment, user('1', { name: 'Sam Planted' })], [user('1', { name: 'Sam Planted' }), comment]]) expect(sortedOf(resources).sought).toMatchObject([{ replacement: 'user-1' }])
  })
})

describe('the sweep of a text', () => {
  const sweeper = sweeperOf([
    user('1', { name: 'greenhouse', display_name: 'Sam Planted', mail: 'sam@planted.test', path: { alias: '/people/sam', langcode: 'en' } }),
    user('2', { name: 'Harvest', display_name: 'Pat "O\'Planted"' }), user('3', { name: 'editor', display_name: 'Al' }), user('4', { field_about: `Long ${'planted '.repeat(40)}` }),
  ])

  it.each([
    ['By Sam Planted.', 'By user-1.'],
    ['by SAM PLANTED', 'by user-1'],
    ['greenhouse, greenhouse!', 'user-1, user-1!'],
    ['Write to sam@planted.test or Sam@Planted.Test', 'Write to user-1@example.com or user-1@example.com'],
    ['xsam@planted.testx', 'xuser-1@example.comx'],
    ['/mail?to=sam%40planted.test&by=Sam%20Planted&or=Sam+Planted&at=%2Fgreenhouse', '/mail?to=user-1%40example.com&by=user-1&or=user-1&at=%2Fuser-1'],
    ['Pat &quot;O&#039;Planted&quot; and Pat "O\'Planted"', 'user-2 and user-2'],
    ['See /people/sam now', 'See /redacted now'],
    ['The Harvest, and the harvest', 'The user-2, and the harvest'],
    [`<p>Long ${'planted '.repeat(39)}planted</p>`, '<p>redacted</p>'],
  ])('turns %s into %s', (text, expected) => {
    expect(sweeper.text(text, 'place', 'content')).toBe(expected)
  })

  it.each(['The editor of Al', 'Greenhouses', 'sam-planted.html', 'user-1'])('leaves %s', (text) => {
    expect(sweeper.text(text, 'place', 'content')).toBe(text)
  })

  it('leaves the path of a file, and what stands around it is swept', () => {
    const image = '/sites/default/files/styles/wide/public/2024-01/greenhouse.jpg?v=1'
    expect(sweeper.text(`<img src="${image}" alt="Sam Planted">`, 'place', 'content')).toBe(`<img src="${image}" alt="user-1">`)
    expect(sweeper.text('public://Sam-Planted.jpg', 'place', 'content')).toBe('public://Sam-Planted.jpg')
  })

  it('leaves a name in configuration, and takes an address out of it', () => {
    expect(sweeper.text('Sam Planted, sam@planted.test', 'place', 'configuration')).toBe('Sam Planted, user-1@example.com')
  })

  it('counts each hit by what became of it, and by place', () => {
    const counted = sweeperOf([user('1', { name: 'Sam Planted', mail: 'sam@planted.test' }), user('2', { name: 'editor' }), user('3', { name: 'Harvest' })])
    counted.text('Sam Planted and Sam Planted, sam@planted.test', 'a', 'content')
    counted.text('sam-planted, the editor, Harvests and harvests', 'a', 'content')
    counted.text('editor Sam Planted', 'b', 'configuration')
    counted.text('Sam Planted.jpg', 'c', 'file')
    expect(counted.counts()).toEqual({
      values: { sought: 3, short: 0, common: 1 },
      hits: { replaced: { a: 3 }, common: { a: 1, b: 1 }, configuration: { b: 1 }, file: { c: 1 }, joined: { a: 2 } },
    })
  })

  it('says whether a text has one', () => {
    expect(['?name=Sam%20Planted', 'mailto:sam@planted.test'].map(sweeper.holds)).toEqual([true, true])
    expect(sweeper.holds('?name=editor')).toBe(false)
  })

  it('does nothing where nothing was replaced', () => {
    expect(sweeperOf([]).text('Sam Planted', 'place', 'content')).toBe('Sam Planted')
  })
})

describe('the family of a route', () => {
  it.each([
    ['GET /es/router/translate-path?path=%2Fsam', 'router'], ['GET /system/menu/main/linkset', 'menus'], ['GET /jsonapi/menu_items/main', 'menus'], ['GET /jsonapi/views/a/b', 'views'],
    ['GET /jsonapi', 'JSON:API'], ['GET /canvas/content-api', 'Canvas'], ['GET /people/sam', 'other routes'],
  ])('of %s is %s', (key, family) => { expect(routeFamily(key, ['', 'es'])).toBe(family) })
})

describe('a recording with names in its text', () => {
  const by = { uid: { data: { type: 'user--user', id: 'sam', meta: { drupal_internal__target_id: 7 } } } }
  const sam: Row = { resource: user('sam', { drupal_internal__uid: 7, name: 'greenhouse', display_name: 'Sam Planted', mail: 'sam@planted.test', preferred_langcode: 'en' }), visitor: user('sam', { display_name: 'Sam Planted' }) }
  const picture = { type: 'file--file', id: 'f', meta: { alt: 'Sam Planted at work', drupal_internal__target_id: 3 } }
  const url = '/sites/default/files/greenhouse.jpg'
  const site: Site = {
    types: {
      'node--page': [row('node--page', 'a', { drupal_internal__nid: 1, title: 'A talk with Sam Planted', field_desk: 'Ask sam@planted.test', field_credit: 'Sam Planted' }, { ...by, field_image: { data: picture } })],
      'user--user': [sam],
      'file--file': [row('file--file', 'f', { filename: 'greenhouse.jpg', uri: { value: 'public://greenhouse.jpg', url } })],
      'user_role--user_role': [row('user_role--user_role', 'r', { drupal_internal__id: 'r', label: 'Friends of Sam Planted', dependencies: {}, note: 'Ask sam@planted.test' })],
    },
    config: ['user_role--user_role'],
    more: {
      [url]: { body: 'bytes' },
      '/router/translate-path?path=%2Fnode%2F1': { body: { label: 'A talk with Sam Planted', entity: { type: 'node', uuid: 'a' } } },
      '/people?by=greenhouse': { body: { 'sam@planted.test': 1, 'SAM@planted.test': 2, list: [{ type: 'person', id: 'greenhouse', name: 'greenhouse' }] } },
    },
  }
  const config = { routes: ['/people?by=greenhouse'], sanitize: { fields: { 'node--page.field_credit': 'keep' } } }

  it('sweeps content, the routes and their keys, and counts by place', async () => {
    const { out, resources, recorded } = await recordSiteOf(site, config)
    const [page] = resources('node--page')!
    expect(page!.attributes).toEqual({ drupal_internal__nid: 1, title: 'A talk with user-7', field_desk: 'Ask user-7@example.com', field_credit: 'Sam Planted' })
    expect(page!.relationships!.field_image).toEqual({ data: { ...picture, meta: { alt: 'user-7 at work', drupal_internal__target_id: 3 } } })
    expect(recorded()['GET /router/translate-path?path=%2Fnode%2F1']!.body).toMatchObject({ label: 'A talk with user-7' })
    expect(recorded()['GET /people?by=user-7']!.body).toEqual({ 'user-7@example.com': 1, 'user-7@example.com.2': 2, list: [{ type: 'person', id: 'greenhouse', name: 'user-7' }] })
    expect(out).toContain('Replaced values looked for in the rest of the snapshot: 3. Not looked for: 0 shorter than 6 characters, and 0 too common')
    expect(out).toContain('  router: 1')
    expect(out).toContain('  node--page.title: 2')
  })

  it('keeps the name of a role, and the name of a file where the config says so', async () => {
    const { resources, files, out } = await recordSiteOf(site, { ...config, sanitize: { ...config.sanitize, files: { hashNames: false } } })
    expect(resources('file--file')![0]!.attributes).toEqual({ filename: 'greenhouse.jpg', uri: { value: 'public://greenhouse.jpg', url } })
    expect(files()).toEqual(['greenhouse.jpg'])
    expect(resources('user_role--user_role')![0]!.attributes).toMatchObject({ label: 'Friends of Sam Planted', note: 'Ask user-7@example.com' })
    expect(out).toContain('  file--file.uri: 4')
    expect(out).toContain('  user_role--user_role.label: 2')
  })
})

it('takes the values out of a text about the snapshot without a count', () => {
  const sweeper = sweeperOf([user('1', { name: 'Sam Planted', mail: 'sam@planted.test' })])
  expect(sweeper.mask('Sam Planted <SAM@planted.test> has 3')).toBe('user-1 <user-1@example.com> has 3')
  expect(sweeper.counts().hits.replaced).toEqual({})
})
