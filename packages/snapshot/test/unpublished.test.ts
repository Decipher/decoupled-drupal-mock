/** Who reads unpublished content: the rules a snapshot holds, and what it leaves out. Every value here is made up. */

import type { Access } from 'decoupled-drupal-mock'
import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULTS } from '../src/sanitize/defaults'
import { createPolicy } from '../src/sanitize/policy'
import type { SanitizeRules } from '../src/sanitize/policy'
import { policyHash } from '../src/sanitize/policy-hash'
import { NODE_ACCESS_PROJECTS, rulesFor, tableFor } from '../src/sanitize/unpublished'
import type { ReadingRules } from '../src/sanitize/unpublished'
import { OFF, recordSiteOf, resource, row, withDrafts } from './sanitize-site'
import type { Row, Site } from './sanitize-site'
import { closeServers } from './serve'

afterEach(closeServers)

const none = (given: Row): Row => ({ ...given, visitor: 'none' })
const node = (id: string, nid: number, more: Record<string, unknown> = {}): Row => row('node--article', id, { drupal_internal__nid: nid, status: true, langcode: 'en', title: `Plums ${nid}`, ...more }, { uid: { data: { type: 'user--user', id: 'writer', meta: { drupal_internal__target_id: 5 } } } })
const draft = (id: string, nid: number, more: Record<string, unknown> = {}): Row => none(node(id, nid, { status: false, ...more }))
const writer = row('user--user', 'writer', { drupal_internal__uid: 5, name: 'Plum Grower', preferred_langcode: 'en' })
const role = (id: string, permissions: string[] = []): Row => none(row('user_role--user_role', `role-${id}`, { drupal_internal__id: id, permissions, dependencies: {} }))
const site: Site = {
  types: {
    'node--article': [node('a', 1), draft('b', 2, { path: { alias: '/plums-to-come' } }), draft('c', 3)],
    'media--image': [none(row('media--image', 'm', { drupal_internal__mid: 1, status: false }))],
    'block_content--basic': [row('block_content--basic', 'box', { drupal_internal__id: 1, status: true })],
    'taxonomy_term--tags': [row('taxonomy_term--tags', 't', { drupal_internal__tid: 1, status: true }), none(row('taxonomy_term--tags', 'u', { drupal_internal__tid: 2, status: false }))],
    'comment--comment': [row('comment--comment', 'said', { status: true }), none(row('comment--comment', 'held', { status: false }))],
    'acme_event--fair': [row('acme_event--fair', 'fair', { status: true }), none(row('acme_event--fair', 'secret-fair', { status: false }))],
    'user--user': [writer],
    'user_role--user_role': [role('editor', ['access content'])],
  },
  config: ['user_role--user_role'],
}

type Governed = Record<string, Access & { unpublished?: ReadingRules }>
type Options = Parameters<typeof recordSiteOf>[2]
const record = async (config: Record<string, unknown> = {}, given: Site = site, options: Options = {}) => {
  const run = await recordSiteOf(given, withDrafts(config), options)
  expect(run.code, run.out.join('\n')).toBe(0)
  return {
    ...run,
    rules: (langcode = 'en') => Object.fromEntries(Object.entries(run.access(langcode) as Governed).flatMap(([type, { unpublished }]) => unpublished ? [[type, unpublished]] : [])),
    ids: (type: string, langcode = 'en') => run.resources(type, langcode)?.map(({ id }) => id),
    block: () => (run.manifest() as unknown as { snapshot: { sanitize: Record<string, unknown> } }).snapshot.sanitize,
  }
}
const withModules = (...names: string[]) => ({ drupal: { core: '11.5.1', profile: 'minimal', modules: Object.fromEntries(names.map((name) => [name, '1.0.0'])) } })
const BYPASS = { permissions: ['bypass node access'] }
const ANY = { permissions: ['access content', 'view any unpublished content'] }
const OWN = { permissions: ['access content', 'view own unpublished content'], own: true }
const PLAIN = { read: [BYPASS, OWN], listed: [BYPASS, OWN] }
const MODERATED = { read: [BYPASS, ANY, OWN], listed: [BYPASS, OWN] }

const ON = 'With `sanitize.unpublished` on, whoever gets the snapshot can read every draft in it. Take the setting out of the config, or set it to `drop`, to leave drafts out.'

describe('the built-in rules', () => {
  const one = (permission: string, own?: true) => ({ permissions: [permission], ...(own ? { own } : {}) })

  it.each([
    ['node', true, MODERATED], ['node', false, PLAIN],
    ['media', true, { read: [one('administer media'), one('view any unpublished content'), one('view own unpublished media', true)], listed: [one('administer media')] }],
    ['media', false, { read: [one('administer media'), one('view own unpublished media', true)], listed: [one('administer media')] }],
    ['block_content', true, { read: ['administer block content', 'access block library', 'view unpublished block content', 'view any unpublished content'].map((name) => one(name)), listed: ['administer block content', 'access block library'].map((name) => one(name)) }],
    ['block_content', false, { read: ['administer block content', 'access block library', 'view unpublished block content'].map((name) => one(name)), listed: ['administer block content', 'access block library'].map((name) => one(name)) }],
    ['taxonomy_term', true, { read: ['administer taxonomy', 'view any unpublished content'].map((name) => one(name)), listed: [one('administer taxonomy')] }],
    ['taxonomy_term', false, { read: [one('administer taxonomy')], listed: [one('administer taxonomy')] }],
  ])('has the ones of %s, with Content Moderation: %s', (entity, moderated, rules) => {
    for (const core of ['10.6.0', '11.5.1', '12.0.0']) expect(rulesFor(entity, { core, moderated })).toEqual(rules)
  })

  it('takes the last table that the release of core has come to', () => {
    const tables = ['0', '11.5', '12.1.2'].map((since) => ({ since, probed: since, rows: {} }))
    expect(['10.6.0', '11.5.0', '11.5.1-dev', '12.1.1', '12.1.2', '13', 'x'].map((core) => tableFor(core, tables).since)).toEqual(['0', '11.5', '11.5', '11.5', '12.1.2', '12.1.2', '0'])
    expect(tableFor('11.5.1').probed).toBe('11.5.1')
    expect(tableFor('9.0.0', tables.slice(1)).since).toBe('11.5')
  })

  it('has none for any other entity type', () => {
    expect(rulesFor('comment', { core: '11.5.1', moderated: true })).toBeUndefined()
  })
})

describe('a snapshot with unpublished content', () => {
  it('holds both rules for each type that has some, and for no other', async () => {
    const { rules, ids } = await record()
    expect(ids('node--article')).toEqual(['a', 'b', 'c'])
    expect(rules()).toEqual({ 'node--article': PLAIN, 'media--image': rulesFor('media', { core: '11.0.0', moderated: false }), 'taxonomy_term--tags': rulesFor('taxonomy_term', { core: '11.0.0', moderated: false }) })
  })

  it('holds the rest of what a visitor may read as before', async () => {
    const { access } = await record()
    expect(access()['node--article']).toMatchObject({ visible: ['a'], refusals: expect.anything() as unknown })
  })

  it.each(['bypass node access', 'library', 'Plum Grower'])('has the permissions of the rules as Drupal names them where an account is called %s', async (name) => {
    const named = row('user--user', 'writer', { drupal_internal__uid: 5, name, preferred_langcode: 'en' })
    const box = none(row('block_content--basic', 'box', { drupal_internal__id: 1, status: false }))
    const refused = { status: 403, body: { errors: [{ status: '403', detail: `Only for ${name}.` }] } }
    const run = await record({}, { ...site, types: { ...site.types, 'user--user': [named], 'block_content--basic': [box] }, more: { '/jsonapi/block_content/basic/box': refused } })
    expect(run.rules()['node--article']).toEqual(PLAIN)
    expect(run.rules()['block_content--basic']).toEqual(rulesFor('block_content', { core: '11.0.0', moderated: false }))
    // The rest of the file is looked through as before.
    expect(JSON.stringify(run.access()['block_content--basic']!.refusals)).toContain('Only for user-5.')
  })

  it('leaves out the unpublished resources of every other type, with every trace of them', async () => {
    const more = { ...site.types, 'node--article': [row('node--article', 'a', { drupal_internal__nid: 1, status: true }, { field_fairs: { data: [{ type: 'acme_event--fair', id: 'fair' }, { type: 'acme_event--fair', id: 'secret-fair' }] } })] }
    const run = await record({ routes: ['/fairs'] }, { ...site, types: more, more: { '/fairs': { body: { data: site.types['acme_event--fair']!.map((given) => given.resource) } } } }, { requests: ['/fairs', '/jsonapi/node/article/a'] })
    expect(run.ids('acme_event--fair')).toEqual(['fair'])
    expect(run.ids('comment--comment')).toEqual(['said'])
    expect(run.resources('node--article')![0]!.relationships!.field_fairs!.data).toEqual([{ type: 'acme_event--fair', id: 'fair' }])
    expect(run.recorded()['GET /fairs']!.body).toMatchObject({ data: [{ id: 'fair' }] })
    expect(run.reads().map(({ request }) => request)).toEqual(['/jsonapi/node/article/a'])
    // The terminal names the slowest request, which can be the one for this resource.
    expect(run.everything().replace(/^ {2}Time: .*$/m, '')).not.toContain('secret-fair')
  })

  it('has rules for a type that is kept whole, and none for another one of those', async () => {
    const { rules, ids } = await record({ sanitize: { types: { 'node--*': 'keep', 'acme_event--*': 'keep' } } })
    expect(rules()['node--article']).toEqual(PLAIN)
    expect(ids('acme_event--fair')).toEqual(['fair', 'secret-fair'])
    expect(rules()).not.toHaveProperty(['acme_event--fair'])
  })

  it('does not take a blocked account or a temporary file for unpublished', async () => {
    const blocked = { ...writer, resource: { ...writer.resource, attributes: { ...writer.resource.attributes, status: false } } }
    const types = { ...site.types, 'user--user': [blocked], 'file--file': [row('file--file', 'f', { status: false, uri: { url: 'https://cdn.test/f.png' } })] }
    const { report } = await record({ sanitize: { types: { 'file--file': 'keep' } } }, { ...site, types })
    expect(report()!.json.types.filter(({ type }) => ['user--user', 'file--file'].includes(type)).map(({ unpublished }) => unpublished)).toEqual([0, 0])
  })

  it('has none where a visitor read the site', async () => {
    const { rules } = await record({}, site, { visitor: true })
    expect(rules()).toEqual({})
  })

  it('has none where nothing is sanitized', async () => {
    const { rules, ids, block } = await record({ sanitize: OFF })
    expect(ids('acme_event--fair')).toEqual(['fair', 'secret-fair'])
    expect(rules()).toEqual({})
    expect(block()).toMatchObject({ unpublished: 'kept' })
  })
})

describe('a node that is unpublished in one language alone', () => {
  const copy = (langcode: string, status: boolean): Row => ({ ...node('n', 1, { status, langcode, title: `Plums ${langcode}` }), onlyIn: langcode, ...(status ? {} : { visitor: 'none' as const }) })
  const alone = (english: boolean): Site => ({ types: { 'node--article': [copy('en', english), copy('es', !english)] } })
  const held = (run: Awaited<ReturnType<typeof record>>, langcode: string) => run.resources('node--article', langcode)!.map(({ id, attributes }) => [id, attributes!.langcode, attributes!.status])

  it.each([[true], [false]])('is kept in both, each copy with its own status and langcode, when English is published: %s', async (english) => {
    for (const unpublished of ['roles', 'drop']) {
      const run = await record({ sanitize: { unpublished } }, alone(english))
      expect(held(run, 'en')).toEqual([['n', 'en', english]])
      expect(held(run, 'es')).toEqual([['n', 'es', !english]])
      // The copy is there whatever the setting says, so its rules are too, in each language.
      expect([run.rules('en'), run.rules('es')]).toEqual([{ 'node--article': PLAIN }, { 'node--article': PLAIN }])
    }
  })
})

describe('a node that has no translation', () => {
  it('has the copy of the default language in the second one, which is unpublished there as well', async () => {
    const run = await record({}, { types: { 'node--article': [node('a', 1), draft('b', 2)] } })
    expect(run.resources('node--article', 'es')!.map(({ id, attributes }) => [id, attributes!.langcode, attributes!.status])).toEqual([['a', 'en', true], ['b', 'en', false]])
    expect(run.rules('es')).toEqual({ 'node--article': PLAIN })
  })
})

describe('Content Moderation', () => {
  const having = async (types: Site['types'], config = {}) => (await record(config, { ...site, types: { ...site.types, ...types } })).rules()['node--article']

  it('is told by the module list, by configuration that depends on it, by the state of a node and by a role', async () => {
    expect(await having({}, withModules('content_moderation'))).toEqual(MODERATED)
    expect(await having({ 'workflow--workflow': [none(row('workflow--workflow', 'w', { dependencies: { module: ['content_moderation'] } }))] })).toEqual(MODERATED)
    expect(await having({ 'node--page': [row('node--page', 'p', { status: true, moderation_state: null })] })).toEqual(MODERATED)
    expect(await having({ 'user_role--user_role': [role('editor', ['view any unpublished content'])] })).toEqual(MODERATED)
  })

  it('is not taken to be there without any of these', async () => {
    expect(await having({ 'acme_event--fair': [row('acme_event--fair', 'fair', { moderation_state: 'draft' })] }, withModules('decoupled_router'))).toEqual(PLAIN)
  })
})

describe('sanitize.unpublished', () => {
  it('leaves every unpublished resource out with `drop`', async () => {
    const { ids, rules, block, recorded } = await record({ sanitize: { unpublished: 'drop' } })
    expect([ids('node--article'), ids('media--image'), ids('taxonomy_term--tags')]).toEqual([['a'], undefined, ['t']])
    expect(rules()).toEqual({})
    expect(block()).toMatchObject({ unpublished: 'drop' })
    expect(Object.keys(recorded()).join()).not.toMatch(/node%2F[23]|plums/)
  })

  it('adds alternatives of the config to the built-in ones, for each type of the entity type', async () => {
    const mine = { permissions: ['access content', 'view any article drafts'] }
    const { rules, block } = await record({ sanitize: { unpublished: { node: { read: [mine], listed: [] }, media: { listed: [{ permissions: ['see plums'], own: true }] } } } })
    expect(rules()['node--article']).toEqual({ read: [...PLAIN.read, mine], listed: PLAIN.listed })
    expect(rules()['media--image']!.listed).toEqual([{ permissions: ['administer media'] }, { permissions: ['see plums'], own: true }])
    expect(block()).toMatchObject({ unpublished: { node: { read: [mine], listed: [] }, media: { read: [], listed: [{ permissions: ['see plums'], own: true }] } } })
  })

  it('is `drop` by default, which leaves the same out from the same requests', async () => {
    const [absent, drop] = [await recordSiteOf(site, {}), await record({ sanitize: { unpublished: 'drop' } })]
    expect(absent.resources('node--article')!.map(({ id }) => id)).toEqual(['a'])
    for (const type of Object.keys(site.types)) expect(absent.resources(type), type).toEqual(drop.resources(type))
    expect(absent.access()).toEqual(drop.access())
    expect(absent.lines()).toEqual(drop.lines())
    expect((absent.manifest() as unknown as { snapshot: { sanitize: unknown } }).snapshot.sanitize).toEqual(drop.block())
    expect(drop.block()).toMatchObject({ unpublished: 'drop', unpublishedWithNodeAccess: 'drop' })
  })

  it('makes no difference to what a visitor\'s snapshot has', async () => {
    const [absent, roles] = [await recordSiteOf(site, {}, { visitor: true }), await record({}, site, { visitor: true })]
    for (const type of Object.keys(site.types)) expect(absent.resources(type), type).toEqual(roles.resources(type))
    expect(absent.access()).toEqual(roles.access())
    expect(absent.lines()).toEqual(roles.lines())
  })

  it('takes an object without rules for one that keeps it', async () => {
    const { ids, block } = await record({ sanitize: { unpublished: {} } })
    expect(ids('node--article')).toEqual(['a', 'b', 'c'])
    expect(block()).toMatchObject({ unpublished: 'roles' })
  })

  it.each([['roles'], [{ node: { read: [{ permissions: ['x'] }] } }]])('warns before anything is read when it keeps drafts: %j', async (unpublished) => {
    for (const flags of [[], ['--plan']]) {
      const { err, out } = await record({ sanitize: { unpublished } }, site, { flags })
      expect(err).toContain(ON)
      if (flags.length) expect(out).toContain(`  ${ON}`)
    }
  })

  it('warns before anything is read when a rule keeps a type with its drafts, and names the rules', async () => {
    const types = { 'node--article': 'keep', 'media--*': 'keep', 'node--page': 'permitted', 'view--view': 'keep', 'user--user': 'keep', 'file--file': 'keep', 'user_role--*': 'keep' }
    const line = 'With `keep` for `node--article`, `media--*` in `sanitize.types`, drafts are kept too, whatever `sanitize.unpublished` says. Whoever gets the snapshot can read every one of them. Set `permitted` in its place to go by `sanitize.unpublished`.'
    for (const flags of [[], ['--plan']]) {
      const { err, out } = await record({ sanitize: { types, unpublished: 'drop' } }, site, { flags })
      expect(err[0]).toBe(line)
      if (flags.length) expect(out).toContain(`  ${line}`)
      expect((await record({ sanitize: { types } }, site, { flags })).err.slice(0, 2)).toEqual([ON, line])
    }
  })

  it('does not warn of a rule that keeps no draft, or of any when a visitor reads the site', async () => {
    const plan = { flags: ['--plan'] }
    const quiet = [
      await record({ sanitize: { types: { 'node--article': 'permitted', 'view--view': 'keep', 'user--user': 'keep' } } }, site, plan),
      await record({ sanitize: { types: { 'node--article': 'keep' } } }, site, { ...plan, visitor: true }),
    ]
    for (const run of quiet) expect(run.out.join('\n')).not.toContain('drafts are kept too')
  })

  it('does not warn of it when drafts are left out, or when a visitor reads the site', async () => {
    for (const flags of [[], ['--plan']]) {
      for (const run of [await recordSiteOf(site, {}, { flags }), await record({ sanitize: { unpublished: 'drop' } }, site, { flags }), await record({}, site, { flags, visitor: true })]) expect(run.out.join('\n')).not.toContain(ON)
    }
  })

  it.each([
    [{ unpublished: { comment: { read: [{ permissions: ['x'] }] } } }, /`sanitize\.unpublished\.comment` is for an entity type without reading rules\. They cover `node`, `media`, `block_content` and `taxonomy_term`\./],
    [{ unpublished: { 'node--article': {} } }, /`sanitize\.unpublished\.node--article` is for an entity type without/],
    [{ unpublished: { node: { read: [{ permissions: [] }] } } }, /`sanitize\.unpublished\.node\.read\[0\]` must name a permission/],
    [{ unpublished: { node: { listed: [{ permissions: [' '] }] } } }, /`sanitize\.unpublished\.node\.listed\[0\]` must name a permission/],
    [{ unpublished: { node: { read: [{ own: true }] } } }, /`sanitize\.unpublished\.node\.read\[0\]\.permissions` is required/],
    [{ unpublished: { node: { read: [{ permissions: ['x'], own: false }] } } }, /`sanitize\.unpublished\.node\.read\[0\]\.own` must be true/],
    [{ unpublished: { node: { reads: [] } } }, /`sanitize\.unpublished\.node\.reads` is not a known key/],
    [{ unpublished: 'keep' }, /`sanitize\.unpublished` must be "roles" or "drop"/],
    [{ unpublished: 3 }, /`sanitize\.unpublished` must be an object, not a number/],
    [{ unpublishedWithNodeAccess: 'roles' }, /`sanitize\.unpublishedWithNodeAccess` must be "drop" or "keep"/],
  ])('refuses a mistake before a request is sent: %j', async (sanitize, message) => {
    const { code, out, seen } = await recordSiteOf(site, { sanitize })
    expect(code).toBe(1)
    expect(out.join('\n')).toMatch(message)
    expect(seen).toEqual([])
  })

  it('is in the hash of the policy, whatever order its keys are in', () => {
    const hashOf = (rules: SanitizeRules) => policyHash(createPolicy(rules, DEFAULTS))
    const [a, b] = [{ permissions: ['a', 'b'] }, { permissions: ['c'] }]
    expect(hashOf({ unpublished: 'drop', unpublishedWithNodeAccess: 'drop' })).toBe(hashOf({}))
    expect(hashOf({ unpublished: { node: { read: [a, b] }, media: { read: [a] } } })).toBe(hashOf({ unpublished: { media: { listed: [], read: [a] }, node: { read: [b, { permissions: ['b', 'a'] }] } } }))
    expect(new Set([{}, { unpublished: 'roles' as const }, { unpublished: { node: { read: [a] } } }, { unpublished: { node: { listed: [a] } } }, { unpublishedWithNodeAccess: 'keep' as const }].map(hashOf)).size).toBe(5)
  })
})

describe('a plan', () => {
  const planned = async (config: Record<string, unknown>) => (await record({ ...withModules('pathauto'), ...config }, site, { flags: ['--plan'] })).out.filter((line) => /unpublished/i.test(line) && !line.includes(ON))
  const KEPT = 'Unpublished content: that of nodes, media, content blocks and terms is kept, with the rules for who reads it. That of any other type is left out, unless a rule keeps the type.'
  const ASKED = '  Decoupled Router with the token as well, for each path of the unpublished content that is kept, and one such resource of each type as a visitor'

  it('says what becomes of unpublished content', async () => {
    expect(await planned({})).toEqual([KEPT, ASKED])
    // Some stays with that setting too, and the router and a visitor are asked for it.
    for (const sanitize of [{ unpublished: 'drop' }, { unpublished: undefined }]) expect(await planned({ sanitize })).toEqual(['Unpublished content: left out, unless it is published in another language or a rule keeps its type.', ASKED])
    expect(await planned({ sanitize: { unpublished: { node: { read: [{ permissions: ['x'] }] } } } })).toEqual([KEPT.replace('reads it.', 'reads it and what the config adds to them for node.'), ASKED])
  })

  it('names a node access module before anything is read, or says that there is no list to look in', async () => {
    const unknown = 'Unpublished nodes: the config names no module with its version, so nothing tells whether the site has one that decides who reads a node.'
    expect((await planned(withModules()))[1]).toBe(unknown)
    // The ones that `init` found by looking at the site are no whole list.
    const found = { drupal: { core: '11.5.1', modules: { decoupled_router: 'unknown' } } }
    expect((await planned(found))[1]).toBe(unknown)
    expect(await planned({ drupal: { ...found.drupal, modules: { decoupled_router: 'unknown', pathauto: '1.0.0' } } })).not.toContain(unknown)
    expect((await planned(withModules('group')))[1]).toBe('Unpublished nodes: left out unless a rule keeps their type. The module list names group, which decides who reads a node.')
    expect((await planned({ ...withModules('group'), sanitize: { unpublishedWithNodeAccess: 'keep' } }))[1]).toBe('Unpublished nodes: kept. The module list names group, which decides who reads a node.')
  })
})

describe('a site with a node access module', () => {
  it('knows the projects that the plan names', () => {
    expect([...NODE_ACCESS_PROJECTS].sort()).toEqual(['content_access', 'domain', 'forum_access', 'group', 'node_view_permissions', 'nodeaccess', 'permissions_by_term', 'private_content', 'tac_lite', 'unpublished_node_permissions', 'view_unpublished'])
  })

  it('has its unpublished nodes left out, and no other type', async () => {
    const { ids, rules, block } = await record(withModules('group', 'pathauto'))
    expect(ids('node--article')).toEqual(['a'])
    expect(ids('media--image')).toEqual(['m'])
    expect(Object.keys(rules())).toEqual(['media--image', 'taxonomy_term--tags'])
    expect(block()).toMatchObject({ unpublishedWithNodeAccess: 'drop' })
  })

  it.each([[{ unpublishedWithNodeAccess: 'keep' }], [{ types: { 'node--article': 'keep' } }]])('keeps them under the rules where the config says so: %j', async (sanitize) => {
    const { ids, rules } = await record({ ...withModules('domain'), sanitize })
    expect(ids('node--article')).toEqual(['a', 'b', 'c'])
    expect(rules()['node--article']).toEqual(PLAIN)
  })
})

describe('the router and an unpublished resource', () => {
  const ask = (path: string, lang = '') => `${lang}/router/translate-path?path=${encodeURIComponent(path)}`
  const found = { body: { entity: { type: 'node', uuid: 'b' }, jsonapi: { resourceName: 'node--article' } } }
  const denied = { status: 403, body: { message: 'Access denied for entity.' } }

  it('is asked for each path of it with the token and then as a visitor, in each language', async () => {
    const { seen, recorded, out } = await record()
    const asked = seen.filter(({ url }) => url === ask('/node/2')).map(({ headers }) => !!headers.authorization)
    expect(asked).toEqual([true, false])
    for (const url of [ask('/plums-to-come'), ask('/node/3'), ask('/taxonomy/term/2'), ask('/es/node/2'), ask('/node/2', '/es'), ask('/es/node/2', '/es')]) expect(seen.filter((one) => one.url === url).map(({ headers }) => !!headers.authorization), url).toEqual([true, false])
    // What a visitor reads is asked for as before.
    expect(seen.filter(({ url }) => url === ask('/node/1')).map(({ headers }) => !!headers.authorization)).toEqual([false])
    expect(Object.keys(recorded()).filter((key) => key.endsWith('#administrator'))).toContain(`GET ${ask('/node/2')}#administrator`)
    expect(out).toContain('en: 4 router lookups with the token, for the paths of unpublished resources')
  })

  it('is recorded with both of its answers', async () => {
    const run = await record({}, { ...site, more: { [ask('/node/2')]: denied } })
    expect(run.recorded()[`GET ${ask('/node/2')}`]).toMatchObject({ status: 403, body: denied.body })
    const open = await record({}, { ...site, more: { [ask('/node/2')]: found } })
    expect(open.recorded()[`GET ${ask('/node/2')}#administrator`]!.body).toEqual(found.body)
  })

  it('is not asked with the token on account of what is left out', async () => {
    const { seen } = await record({ sanitize: { unpublished: 'drop' } })
    expect(seen.filter(({ url, headers }) => url.includes('/router/') && headers.authorization)).toEqual([])
  })

  it('has the refusal of one resource of each type, as a visitor gets it', async () => {
    const challenge = { status: 401, headers: { 'www-authenticate': 'Basic realm="Plums"' }, body: { errors: [{ status: '401', detail: 'No authentication credentials provided.' }] } }
    const { recorded } = await record({}, { ...site, more: { '/jsonapi/media/image/m': challenge } })
    const refused = Object.entries(recorded()).filter(([key]) => key.endsWith('#visitor'))
    expect(refused.map(([key, { status }]) => [key, status])).toEqual([['GET /jsonapi/node/article/b#visitor', 403], ['GET /jsonapi/media/image/m#visitor', 401], ['GET /jsonapi/taxonomy_term/tags/u#visitor', 403]])
    expect(refused[1]![1].body).toEqual(challenge.body)
  })

  it('takes the refusal in the language where the resource is unpublished', async () => {
    const spanish: Row[] = [{ ...node('n', 1), onlyIn: 'en' }, { ...draft('n', 1, { langcode: 'es' }), onlyIn: 'es' }]
    const { recorded } = await record({}, { types: { 'node--article': spanish } })
    expect(Object.keys(recorded()).filter((key) => key.endsWith('#visitor'))).toEqual(['GET /es/jsonapi/node/article/n#visitor'])
  })

  it('has none where a visitor reads what is unpublished', async () => {
    const { recorded, rules } = await record({}, { types: { 'node--article': [{ resource: resource('node--article', 'x', { drupal_internal__nid: 9, status: false }) }] } })
    expect(Object.keys(recorded()).join()).not.toContain('#visitor')
    expect(rules()['node--article']).toEqual(PLAIN)
  })
})
