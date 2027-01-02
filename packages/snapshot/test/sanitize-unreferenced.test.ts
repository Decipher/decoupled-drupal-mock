/** The parts of a page that no kept resource refers to, or that it refers to at another revision. Every text here is made up. */

import type { Resource } from 'decoupled-drupal-mock'
import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULTS } from '../src/sanitize/defaults'
import { createPolicy } from '../src/sanitize/policy'
import { policyHash } from '../src/sanitize/policy-hash'
import { childTypes, findUnreferenced } from '../src/sanitize/unreferenced'
import { closeServers } from './serve'
import { recordSiteOf, resource, row } from './sanitize-site'
import type { Row, Site } from './sanitize-site'

afterEach(closeServers)

/** A reference as Entity Reference Revisions gives one. */
const at = (type: string, id: string, revision: number | string | null) => ({ type, id, meta: { target_revision_id: revision, drupal_internal__target_id: 1 } })
const part = (id: string, revision: number, more: Record<string, unknown> = {}, relationships: Record<string, unknown> = {}): Resource =>
  resource('paragraph--note', id, { drupal_internal__revision_id: revision, parent_id: '1', parent_type: 'node', status: true, ...more }, relationships)
const parts = (...data: unknown[]) => ({ field_parts: { data } })

const find = (resources: Resource[], holds?: (part: Resource) => boolean) => {
  const { unreferenced, revisions } = findUnreferenced(resources, childTypes(resources), holds)
  return { unreferenced: [...unreferenced], revisions: [...revisions] }
}

describe('a type of parts', () => {
  it('is one that something refers to at a revision, or that says what its parent is', () => {
    expect([...childTypes([
      resource('node--page', 'a', {}, { field_quotes: { data: [at('section--quote', 'q', 3)] }, field_term: { data: { type: 'taxonomy_term--tags', id: 't', meta: { drupal_internal__target_id: 1 } } } }),
      resource('box--box', 'b', { parentId: '1', parentType: 'node' }),
    ])].sort()).toEqual(['box--box', 'section--quote'])
  })

  it('is not content with a path of its own, a term, a menu link or a comment', () => {
    expect([...childTypes([
      resource('node--page', 'a', { path: { alias: null } }, { field_next: { data: at('node--page', 'b', 2) } }),
      resource('taxonomy_term--tags', 't', {}, { parent: { data: [{ type: 'taxonomy_term--tags', id: 'virtual' }] } }),
      resource('menu_link_content--main', 'm', { parent: 'menu_link_content:x' }),
      resource('comment--comment', 'c', { entity_type: 'node' }),
      resource('node--page', 'b', {}, { empty: { data: null } }), { type: 'node--bare', id: 'x' },
    ])]).toEqual([])
  })
})

describe('what nothing points at', () => {
  it('is a part that no resource refers to, and what only that one refers to', () => {
    expect(find([
      resource('node--page', 'a', {}, parts(at('paragraph--note', 'used', 1))), resource('node--page', 'alone'),
      part('used', 1, {}, parts(at('paragraph--note', 'inner', 1))), part('inner', 1),
      part('gone', 1, {}, parts(at('paragraph--note', 'below', 1))), part('below', 1),
      part('one', 1, {}, parts(at('paragraph--note', 'other', 1))), part('other', 1, {}, parts(at('paragraph--note', 'one', 1))),
    ])).toEqual({ unreferenced: ['gone', 'below', 'one', 'other'].map((id) => `paragraph--note:${id}`), revisions: [] })
  })

  it('is no part that another field names by its UUID, such as a text that embeds it', () => {
    const id = '0a1b2c3d-0a1b-4a1b-8a1b-0a1b2c3d4e5f'
    expect(find([resource('node--page', 'a', { body: { value: `<x-embed data-entity-uuid="${id}">` } }), part(id, 1)])).toEqual({ unreferenced: [], revisions: [] })
  })

  it('is a part whose revision no reference has', () => {
    const page = (id: string, revision: number | string | null) => resource('node--page', id, {}, parts(at('paragraph--note', 'p', revision)))
    const edited = { unreferenced: [], revisions: ['paragraph--note:p'] }
    const none = { unreferenced: [], revisions: [] }
    expect(find([page('a', 4), part('p', 5)])).toEqual(edited)
    expect(find([page('a', '5'), part('p', 5)])).toEqual(none)
    // Another page shows the revision that is held.
    expect(find([page('a', 4), page('b', 5), part('p', 5)])).toEqual(none)
    // A reference without a revision leads to the one that is held, and so does a part that does not tell its own.
    expect(find([page('a', 4), page('b', null), part('p', 5)])).toEqual(none)
    expect(find([page('a', 4), resource('paragraph--note', 'p', { parent_id: '1', parent_type: 'node' })])).toEqual(none)
    expect(find([page('a', 4), resource('paragraph--note', 'p', { drupal_internal__vid: 5 })])).toEqual(edited)
  })

  it('counts a type that is kept whole as one that points', () => {
    const resources = [resource('box--box', 'b', { parent_id: '1', parent_type: 'node' }, parts(at('paragraph--note', 'p', 1))), part('p', 1)]
    expect(find(resources).unreferenced).toEqual(['box--box:b', 'paragraph--note:p'])
    expect(find(resources, ({ type }) => type === 'box--box').unreferenced).toEqual(['box--box:b'])
  })
})

const none = (given: Row): Row => ({ ...given, visitor: 'none' })
const person = (id: string, uid: number, relationships = {}): Row => row('user--user', id, { drupal_internal__uid: uid, name: `Grower ${id}`, preferred_langcode: 'en' }, relationships)
const by = (id: string) => ({ field_by: { data: { type: 'user--user', id } } })
const noteRow = (...given: Parameters<typeof part>): Row => ({ resource: part(...given) })
const LEFT = 'Beans in the old shed'
const PENDING = 'Beans next summer'
const BELOW = 'Beans below the summer'
const site: Site = {
  types: {
    'node--page': [row('node--page', 'a', { drupal_internal__nid: 1, status: true, title: 'Beans' }, parts(at('paragraph--note', 'used', 1), at('paragraph--note', 'edited', 2)))],
    'paragraph--note': [
      noteRow('used', 1, { note: 'Beans today' }), noteRow('gone', 7, { note: LEFT }, by('gone-writer')), none(noteRow('draft', 9, { note: LEFT, status: false })),
      noteRow('edited', 3, { note: PENDING }, { ...parts(at('paragraph--note', 'below', 4)), ...by('writer') }), noteRow('below', 4, { note: BELOW }), noteRow('of-account', 5),
    ],
    'user--user': [person('gone-writer', 5), person('writer', 6, parts(at('paragraph--note', 'of-account', 5)))],
  },
  more: { '/jsonapi/notes': { body: { data: [part('used', 1), part('gone', 7, { note: LEFT })] } }, '/jsonapi/gone': { body: { data: part('gone', 7, { note: LEFT }) } } },
}
const requests = ['/jsonapi/notes', '/jsonapi/gone', '/jsonapi/node/page/a']
const idsOf = (list: Resource[] | undefined) => (list ?? []).map(({ id }) => id)
const recordWith = async (sanitize: Record<string, unknown> = {}, options = {}) => {
  const run = await recordSiteOf(site, { sanitize: { unpublished: 'roles', ...sanitize }, routes: ['/jsonapi/notes', '/jsonapi/gone'] }, { requests, ...options })
  expect(run.code, run.out.join('\n')).toBe(0)
  const { sanitize: block } = (run.manifest() as unknown as { snapshot: { sanitize: Record<string, unknown> } }).snapshot
  return { ...run, block, notes: idsOf(run.resources('paragraph--note')), accounts: idsOf(run.resources('user--user')), json: run.report()!.json, markdown: run.report()!.markdown }
}

describe('a recording of a site with parts that nothing points at', () => {
  it('keeps them, counts them by type and warns of them, without a value or an id', async () => {
    const { notes, accounts, json, markdown, block, out } = await recordWith()
    // The draft goes as no reading rule covers a paragraph.
    expect(notes).toEqual(['used', 'gone', 'edited', 'below', 'of-account'])
    expect(accounts).toEqual(['gone-writer', 'writer'])
    expect(json.unreferenced).toEqual([{ type: 'paragraph--note', unreferenced: 1, revisions: 1 }])
    expect(json.warnings).toContainEqual(expect.stringMatching(/^Parts of content that nothing in the snapshot refers to: 1\. Parts at another revision than the one that is referred to: 1\..*`sanitize\.unreferenced`/))
    expect(markdown).toContain('| `paragraph--note` | 1 | 1 |')
    expect(out).toContain('Parts of content that nothing kept refers to: 1 kept. At another revision than the one that is referred to: 1 kept.')
    for (const text of [markdown, JSON.stringify(json.unreferenced)]) expect(text).not.toMatch(/Beans|gone|edited/)
    expect(block).not.toHaveProperty('unreferenced')
  })

  it('does not stop at them with --strict', async () => {
    expect((await recordSiteOf(site, {}, { flags: ['--strict'] })).code).toBe(0)
  })

  it('leaves out the ones that nothing refers to, with every trace of them', async () => {
    const { notes, accounts, json, block, everything, access, recorded, reads, out } = await recordWith({ unreferenced: 'drop' })
    expect(notes).toEqual(['used', 'edited', 'below', 'of-account'])
    // An account stays for what refers to it, and nothing does any more.
    expect(accounts).toEqual(['writer'])
    expect(everything()).not.toContain(LEFT)
    expect(access()['paragraph--note']?.visible ?? []).not.toContain('gone')
    expect(recorded()['GET /jsonapi/notes']!.body).toMatchObject({ data: [{ id: 'used' }] })
    expect(recorded()).not.toHaveProperty(['GET /jsonapi/gone'])
    expect(reads().map(({ request }) => request)).toEqual(['/jsonapi/node/page/a'])
    expect(json.unreferenced).toEqual([{ type: 'paragraph--note', unreferenced: 0, revisions: 1 }])
    expect(json.types.find(({ type }) => type === 'paragraph--note')).toMatchObject({ read: 6, kept: 4, left: { 'that nothing refers to': 1, 'unpublished, and no rule covers the type': 1 }, unpublished: 0 })
    expect(block).toMatchObject({ unreferenced: 'drop' })
    expect(out).toContain('Parts of content that nothing kept refers to: 1 left out, 0 kept. At another revision than the one that is referred to: 1 kept.')
  })

  it('leaves out the ones at another revision, and empties what refers to them', async () => {
    const { notes, json, resources, everything, block } = await recordWith({ unreferencedRevisions: 'drop' })
    expect(notes).toEqual(['used', 'gone', 'below', 'of-account'])
    expect(everything()).not.toContain(PENDING)
    expect(resources('node--page')![0]!.relationships!.field_parts!.data).toEqual([at('paragraph--note', 'used', 1)])
    // What only the one that is left out led to stays, and is counted.
    expect(json.unreferenced).toEqual([{ type: 'paragraph--note', unreferenced: 3, revisions: 0 }])
    expect(block).toMatchObject({ unreferencedRevisions: 'drop' })
  })

  it('leaves out all of it with both settings, and then has nothing to say', async () => {
    const { notes, accounts, json, markdown, everything } = await recordWith({ unreferenced: 'drop', unreferencedRevisions: 'drop' })
    expect(notes).toEqual(['used'])
    expect(accounts).toEqual([])
    for (const text of [LEFT, PENDING, BELOW]) expect(everything()).not.toContain(text)
    expect(json.unreferenced).toEqual([])
    expect(json.warnings.join()).not.toContain('Parts of content')
    expect(markdown).toContain('## Parts that nothing refers to')
  })

  it('leaves out the same where every account is kept, and the accounts that are named stay', async () => {
    const both = { unreferenced: 'drop', unreferencedRevisions: 'drop' }
    // The writer is kept by itself here, and so is the part it refers to.
    expect(await recordWith({ ...both, users: { keep: 'all' } })).toMatchObject({ notes: ['used', 'of-account'], accounts: ['gone-writer', 'writer'] })
    expect(await recordWith({ ...both, users: { named: [5] } })).toMatchObject({ notes: ['used'], accounts: ['gone-writer'] })
    expect(await recordWith({ ...both, users: { keep: 'none' } })).toMatchObject({ notes: ['used'], accounts: [] })
  })

  it('leaves out the same as a visitor reads it', async () => {
    const { notes, everything } = await recordWith({ unreferenced: 'drop', unreferencedRevisions: 'drop' }, { visitor: true })
    expect(notes).toEqual(['used'])
    expect(everything()).not.toContain(LEFT)
  })

  it('keeps a type that a rule keeps whole, and still counts it', async () => {
    const { notes, json } = await recordWith({ unreferenced: 'drop', unreferencedRevisions: 'drop', types: { 'paragraph--*': 'keep' } })
    expect(notes).toHaveLength(6)
    expect(json.unreferenced).toEqual([{ type: 'paragraph--note', unreferenced: 2, revisions: 1 }])
  })

  it.each(['node--page.field_parts', 'node--*.field_parts'])('leaves out the ones that only a field without a value would refer to, by %s', async (rule) => {
    const { notes, json, everything } = await recordWith({ unreferenced: 'drop', fields: { [rule]: 'null' } })
    // The account is only referred to by a part that goes, so it and its own part go too.
    expect(notes).toEqual([])
    for (const text of ['Beans today', LEFT, PENDING, BELOW]) expect(everything()).not.toContain(text)
    expect(json.unreferenced).toEqual([])
    const kept = await recordWith({ fields: { [rule]: 'null' } })
    expect(kept.json.unreferenced).toEqual([{ type: 'paragraph--note', unreferenced: 4, revisions: 0 }])
    expect((await recordWith({ unreferenced: 'drop', fields: { [rule]: 'keep' } })).notes).toEqual(['used', 'edited', 'below', 'of-account'])
  })

  it('leaves out one that only a text without a value would embed', async () => {
    const id = '0a1b2c3d-0a1b-4a1b-8a1b-0a1b2c3d4e5f'
    const embeds: Site = { types: { 'node--page': [row('node--page', 'a', { status: true, body: `<x-embed data-entity-uuid="${id}">` })], 'paragraph--note': [noteRow(id, 1)] } }
    const kept = async (sanitize: Record<string, unknown>) => idsOf((await recordSiteOf(embeds, { sanitize: { unreferenced: 'drop', ...sanitize } })).resources('paragraph--note'))
    expect(await kept({})).toEqual([id])
    expect(await kept({ fields: { 'node--page.body': 'null' } })).toEqual([])
  })

  it('says in a plan what is left out', async () => {
    const lines = async (sanitize: Record<string, unknown>) => (await recordSiteOf(site, { sanitize }, { flags: ['--plan'] })).out.filter((line) => line.startsWith('Parts of content'))
    expect(await lines({})).toEqual([])
    expect(await lines({ unreferenced: 'drop' })).toEqual(['Parts of content that nothing kept refers to: left out.'])
    expect(await lines({ unreferencedRevisions: 'drop' })).toEqual(['Parts of content at another revision than the one that is referred to: left out.'])
  })

  it('takes no other word for the settings', async () => {
    const { code, out } = await recordSiteOf(site, { sanitize: { unreferenced: 'none' } })
    expect(code).toBe(1)
    expect(out).toContain('  `sanitize.unreferenced` must be "keep" or "drop".')
  })
})

it('changes the hash of the policy with each setting', () => {
  const hashes = [{}, { unreferenced: 'drop' as const }, { unreferencedRevisions: 'drop' as const }].map((rules) => policyHash(createPolicy(rules, DEFAULTS)))
  expect(new Set(hashes).size).toBe(3)
  expect(policyHash(createPolicy({ unreferenced: 'keep' }, DEFAULTS))).toBe(hashes[0])
})
