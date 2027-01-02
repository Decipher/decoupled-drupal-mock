/** The parts of unpublished content, which a visitor does not read on account of it. Every title and id here is made up. */

import type { Resource } from 'decoupled-drupal-mock'
import { afterEach, describe, expect, it } from 'vitest'
import { recordSiteOf, row } from './sanitize-site'
import type { Row, Site } from './sanitize-site'
import { closeServers } from './serve'

afterEach(closeServers)

type Reference = { type: string, id: string }
const none = (given: Row): Row => ({ ...given, visitor: 'none' })
const to = (type: string, id: string): Reference => ({ type, id })
/** A reference as Entity Reference Revisions gives one. */
const at = (type: string, id: string, revision = 1) => ({ type, id, meta: { target_revision_id: revision, drupal_internal__target_id: 1 } })
const holding = (...data: Reference[]) => ({ field_parts: { data } })
const node = (id: string, nid: number, status: boolean, relationships: Record<string, unknown> = {}, type = 'node--page'): Row => ({ ...row(type, id, { drupal_internal__nid: nid, status, langcode: 'en', title: `Pears ${nid}`, path: { alias: null } }, relationships), ...(status ? {} : { visitor: 'none' as const }) })
const part = (type: string, id: string, relationships: Record<string, unknown> = {}, more: Record<string, unknown> = {}): Row => row(type, id, { drupal_internal__revision_id: 1, parent_id: '1', parent_type: 'node', status: true, ...more }, relationships)
const hidden = (...given: Parameters<typeof part>): Row => none(part(...given))

const TEXT = 'paragraph--text'
const GRID = 'paragraph--grid'
const CELL = 'paragraph--cell'

/** A published page with parts, and a draft whose parts are two deep. The grid is the only one of its type. */
const types: Site['types'] = {
  'node--page': [node('open', 1, true, holding(at(TEXT, 'open-text'))), node('draft', 2, false, holding(at(TEXT, 'draft-text'), at(GRID, 'draft-grid')))],
  [TEXT]: [part(TEXT, 'open-text'), hidden(TEXT, 'draft-text'), hidden(TEXT, 'cell-text')],
  [GRID]: [hidden(GRID, 'draft-grid', holding(at(CELL, 'draft-cell')))],
  [CELL]: [hidden(CELL, 'draft-cell', holding(at(TEXT, 'cell-text')))],
}
const site: Site = { types }
const having = (more: Site['types']): Site => ({ types: { ...types, ...more } })

const record = async (given: Site = site, sanitize: Record<string, unknown> = {}, config: Record<string, unknown> = {}, options: Parameters<typeof recordSiteOf>[2] = {}) => {
  const run = await recordSiteOf(given, { drupal: { core: '11.5.1', profile: 'minimal', modules: { pathauto: '1.0.0' } }, sanitize: { unpublished: 'roles', ...sanitize }, ...config }, options)
  expect(run.code, run.out.join('\n')).toBe(0)
  const { json, markdown } = run.report()!
  return {
    ...run,
    ids: (type: string, langcode = 'en') => run.resources(type, langcode)?.map(({ id }) => id),
    typeOf: (type: string) => json.types.find((one) => one.type === type),
    parts: json.unpublished.parts,
    warned: run.out.filter((line) => line.startsWith('Parts of unpublished content')),
    json,
    markdown,
  }
}
/** The parts of every type here that a snapshot has. */
const held = ({ ids }: Awaited<ReturnType<typeof record>>) => [TEXT, GRID, CELL].map((type) => ids(type))
const WITHOUT = [['open-text'], undefined, undefined]
const targets = (resource: Resource): Reference[] => [resource.relationships!.field_parts!.data ?? []].flat().map(({ type, id }) => ({ type, id }))

describe('the parts of a draft that is kept', () => {
  it('stay with it at any depth, also the only one of its type', async () => {
    const run = await record()
    expect(held(run)).toEqual([['open-text', 'draft-text', 'cell-text'], ['draft-grid'], ['draft-cell']])
    expect(targets(run.resources('node--page')![1]!)).toEqual([to(TEXT, 'draft-text'), to(GRID, 'draft-grid')])
    expect(targets(run.resources(GRID)![0]!)).toEqual([to(CELL, 'draft-cell')])
  })

  it('are still hidden from a visitor, and have no reading rule', async () => {
    const { access } = await record()
    expect(access()[TEXT]).toMatchObject({ visible: ['open-text'] })
    expect(access()[GRID]).toMatchObject({ visible: [] })
    for (const type of [TEXT, GRID, CELL]) expect(access()[type]).not.toHaveProperty('unpublished')
  })

  it('are counted by type in the report, with one warning', async () => {
    const { parts, markdown, warned, json, typeOf, manifest } = await record()
    expect(parts).toEqual([{ type: CELL, count: 1 }, { type: GRID, count: 1 }, { type: TEXT, count: 2 }])
    const [, section = ''] = markdown.split('## Unpublished content\n')
    expect(section.split('\n## ')[0]).toContain('| `paragraph--text` | 2 |')
    expect(section.split('\n## ')[0]).toContain('An account that the rules refuse the content can still get a part of it by its id.')
    expect(warned).toEqual(['Parts of unpublished content in the snapshot: 4, of paragraph--cell, paragraph--grid and paragraph--text. No rule says who reads them, so an account that the rules refuse the content can still get a part by its id.'])
    expect(json.warnings).toContain(warned[0])
    expect(typeOf(GRID)).toMatchObject({ action: 'permitted', why: 'unpublished content that is kept has parts of it', read: 1, visible: 0, kept: 1 })
    expect(manifest()).toMatchObject({ snapshot: { sanitize: { types: { [GRID]: 'permitted' } } } })
    expect(json.leftByDefault).toEqual([])
  })

  it('are in a recorded answer and a recorded request too', async () => {
    const list = '/jsonapi/everything'
    const run = await record({ ...site, more: { [list]: { body: { data: types[GRID]!.map(({ resource }) => resource) } } } }, {}, { routes: [list] }, { requests: [list] })
    expect(run.recorded()[`GET ${list}`]!.body).toMatchObject({ data: [{ id: 'draft-grid' }] })
    expect(run.reads()).toHaveLength(1)
  })

  it('stay where a rule keeps the type of the draft, and through a part of a type that is kept whole', async () => {
    expect(held(await record(site, { types: { 'node--page': 'keep' } }))[1]).toEqual(['draft-grid'])
    const run = await record(site, { types: { [GRID]: 'keep' } })
    expect(run.ids(CELL)).toEqual(['draft-cell'])
    // A rule kept the grid, so it is not one of these.
    expect(run.parts.map(({ type }) => type)).toEqual([CELL, TEXT])
  })

  it('stay for a copy that is unpublished in one language alone', async () => {
    const copies: Row[] = [{ ...node('open', 1, true, holding(at(TEXT, 'open-text'))), onlyIn: 'en' }, { ...node('open', 1, false, holding(at(GRID, 'draft-grid'))), onlyIn: 'es' }]
    expect((await record(having({ 'node--page': copies }))).ids(GRID, 'es')).toEqual(['draft-grid'])
  })

  it('stay below a part that a visitor reads in another language', async () => {
    const page = (langcode: string, status: boolean): Row => ({ ...node('open', 1, status, { ...holding(at(GRID, 'shared')) }), onlyIn: langcode })
    const grid = (langcode: string, cell: string, more: Record<string, unknown> = {}): Row => ({ ...part(GRID, 'shared', holding(at(CELL, cell)), more), onlyIn: langcode })
    const having = (spanish: Row): Site => ({ types: { 'node--page': [page('en', true), page('es', false)], [GRID]: [grid('en', 'open-cell'), none(spanish)], [CELL]: [part(CELL, 'open-cell'), hidden(CELL, 'spanish-cell'), hidden(CELL, 'removed')] } })
    const run = await record(having(grid('es', 'spanish-cell')))
    expect(run.ids(CELL, 'es')).toEqual(['open-cell', 'spanish-cell'])
    expect(targets(run.resources(GRID, 'es')![0]!)).toEqual([to(CELL, 'spanish-cell')])
    // A visitor reads the grid, so it did not stay with the draft.
    expect(run.parts).toEqual([{ type: CELL, count: 1 }])
    // A copy that is unpublished itself does not bring along what is below it, and neither does a type that is `seen`.
    expect((await record(having(grid('es', 'spanish-cell', { status: false })))).ids(CELL, 'es')).toEqual(['open-cell'])
    expect((await record(having(grid('es', 'spanish-cell')), { types: { [GRID]: 'seen' } })).ids(CELL, 'es')).toEqual(['open-cell'])
  })

  it('stay with one that nothing refers to, as long as it stays itself', async () => {
    const box = 'block_content--box'
    const given = (draft: Row): Site => having({ 'node--page': [node('open', 1, true, holding(at(TEXT, 'open-text'), at(box, 'open-box')))], [box]: [row(box, 'open-box', { status: true }), draft] })
    const below = holding(at(GRID, 'draft-grid'))
    const run = await record(given(none(row(box, 'draft-box', { status: false }, below))))
    expect(run.ids(box)).toEqual(['open-box', 'draft-box'])
    expect(held(run)).toEqual([['open-text', 'cell-text'], ['draft-grid'], ['draft-cell']])
    expect(run.json.unreferenced).toEqual([box, CELL, GRID, TEXT].map((type) => ({ type, unreferenced: 1, revisions: 0 })))
    // One that is published in another language stays for that, and so do the parts of its draft.
    const spanish = given({ ...none(row(box, 'draft-box', { status: false }, below)), onlyIn: 'es' })
    spanish.types[box]!.push({ ...row(box, 'draft-box', { status: true }), onlyIn: 'en' })
    expect((await record(spanish)).ids(GRID)).toEqual(['draft-grid'])
    const without = await record(given(none(row(box, 'draft-box', { status: false }, below))), { unreferenced: 'drop' })
    expect([without.ids(box), ...held(without)]).toEqual([['open-box'], ...WITHOUT])
  })

  it('have none to report on a site without any, or for a visitor', async () => {
    for (const run of [await record(having({ 'node--page': [types['node--page']![0]!] })), await record(site, {}, {}, { visitor: true })]) {
      expect(run.parts).toEqual([])
      expect(run.warned).toEqual([])
      expect(run.markdown).not.toContain('Parts kept')
      expect(held(run)).toEqual(WITHOUT)
    }
  })
})

describe('the parts of a draft that is left out', () => {
  it.each<[string, Record<string, unknown>, Record<string, unknown>]>([
    ['every draft is', { unpublished: 'drop' }, {}],
    ['a rule keeps the type and `unpublished` is `drop`', { unpublished: 'drop', types: { 'node--page': 'keep' } }, {}],
    ['its type is `seen`', { types: { 'node--page': 'seen' } }, {}],
    ['its type is dropped', { types: { 'node--page': 'drop' } }, {}],
    ['a node access module is there', {}, { drupal: { core: '11.5.1', profile: 'minimal', modules: { group: '3.0.0' } } }],
  ])('go where %s', async (_, sanitize, config) => {
    const run = await record(site, sanitize, config)
    expect(run.ids(GRID)).toBeUndefined()
    expect([run.ids(TEXT), run.parts, run.warned]).toEqual([['open-text'], [], []])
  })

  it('go with a draft of a type that no rule covers', async () => {
    const event = 'acme_event--fair'
    const run = await record(having({ 'node--page': [types['node--page']![0]!], [event]: [row(event, 'fair', { status: true }), none(row(event, 'later', { status: false }, holding(at(GRID, 'draft-grid'))))] }))
    expect(run.ids(event)).toEqual(['fair'])
    expect(held(run)).toEqual(WITHOUT)
  })
})

describe('what a draft refers to and does not bring along', () => {
  const draftWith = (...data: Reference[]): Row[] => [types['node--page']![0]!, node('draft', 2, false, holding(...data))]

  it('is a part of a type that a rule leaves out, or limits to what a visitor reads', async () => {
    for (const action of ['drop', 'seen']) {
      const run = await record(site, { types: { [GRID]: action } })
      expect(run.ids(GRID)).toBeUndefined()
      // Nothing that is kept leads to what is below it.
      expect(run.ids(CELL)).toBeUndefined()
      expect(run.ids(TEXT)).toEqual(['open-text', 'draft-text'])
    }
  })

  it('is a part of a type that the built-in table leaves out, by its name or its fields', async () => {
    const form = 'webform_submission--ask'
    const renamed = 'shop--purchase'
    const run = await record(having({ 'node--page': draftWith(at(form, 'form'), at(renamed, 'bought')), [form]: [hidden(form, 'form')], [renamed]: [hidden(renamed, 'bought', {}, { order_number: '1', order_items: [] })] }))
    expect([run.ids(form), run.ids(renamed), run.parts]).toEqual([undefined, undefined, []])
  })

  it('is a part that is unpublished itself, and what is below it', async () => {
    const run = await record(having({ [GRID]: [hidden(GRID, 'draft-grid', holding(at(CELL, 'draft-cell')), { status: false })] }))
    expect([run.ids(GRID), run.ids(CELL)]).toEqual([undefined, undefined])
    expect(run.json.unpublished.uncovered.map(({ type }) => type)).toEqual([GRID])
  })

  it('is an account, or a file that is private or hidden', async () => {
    const file = (id: string, scheme: string): Row => none(row('file--file', id, { status: true, uri: { value: `${scheme}://${id}.pdf`, url: `/system/files/${id}.pdf` } }))
    const person = none(row('user--user', 'planter', { drupal_internal__uid: 5, name: 'Planted Name', preferred_langcode: 'en' }))
    const given = having({ 'node--page': draftWith(at('file--file', 'locked'), at('file--file', 'odd'), at('user--user', 'planter')), 'file--file': [file('locked', 'private'), file('odd', 'public')], 'user--user': [person] })
    for (const files of ['seen', 'permitted']) {
      const run = await record(given, { types: { 'file--file': files }, users: { keep: 'none' } })
      expect([run.ids('file--file'), run.ids('user--user'), run.parts]).toEqual([undefined, undefined, []])
    }
  })

  it('is a hidden page or a hidden entity that is no part, and the parts of those', async () => {
    const ledger = 'acme_ledger--entry'
    const run = await record(having({
      'node--page': [...draftWith(to('node--page', 'members'), to(ledger, 'entry')), none(node('members', 3, true, holding(at(GRID, 'draft-grid'))))],
      [ledger]: [none(row(ledger, 'entry', { status: true }))],
    }))
    expect(run.ids('node--page')).toEqual(['open', 'draft'])
    expect([run.ids(ledger), run.ids(GRID)]).toEqual([undefined, undefined])
  })

  it('is a part that it does not refer to any more', async () => {
    const run = await record(having({ [TEXT]: [...types[TEXT]!, hidden(TEXT, 'removed')] }))
    expect(run.ids(TEXT)).toEqual(['open-text', 'draft-text', 'cell-text'])
    expect(run.typeOf(TEXT)).toMatchObject({ left: { 'published and hidden from visitors': 1 } })
  })

  it('is a part that a visitor does not get although a page that they read refers to it', async () => {
    const run = await record(having({ 'node--page': [node('open', 1, true, holding(at(TEXT, 'open-text'), at(TEXT, 'draft-text'))), types['node--page']![1]!] }))
    expect(run.ids(TEXT)).toEqual(['open-text', 'cell-text'])
  })

  it('is a part of a type that the site hides on its published pages too', async () => {
    const note = 'paragraph--desk_note'
    const pages = [node('open', 1, true, holding(at(TEXT, 'open-text'), at(note, 'open-note'))), node('draft', 2, false, holding(at(TEXT, 'draft-text'), at(note, 'draft-note')))]
    const run = await record(having({ 'node--page': pages, [note]: [hidden(note, 'open-note'), hidden(note, 'draft-note')] }))
    expect(run.ids(note)).toBeUndefined()
    expect(run.ids(TEXT)).toEqual(['open-text', 'draft-text'])
  })

  it('is any other resource of a type that stays for a part alone', async () => {
    const box = 'block_content--box'
    const run = await record(having({ 'node--page': draftWith(at(box, 'draft-box')), [box]: [none(row(box, 'draft-box', { status: true })), none(row(box, 'other', { status: true })), none(row(box, 'unfinished', { status: false }))] }))
    expect(run.ids(box)).toEqual(['draft-box'])
    expect(run.typeOf(box)).toMatchObject({ left: { 'published and hidden from visitors': 1, unpublished: 1 }, unpublished: 0 })
  })
})

describe('a part that is held at another revision than the one a draft refers to', () => {
  const edited = having({ [GRID]: [hidden(GRID, 'draft-grid', holding(at(CELL, 'draft-cell')), { drupal_internal__revision_id: 2 })] })

  it('stays, and is counted as any other such part', async () => {
    const run = await record(edited)
    expect(run.ids(GRID)).toEqual(['draft-grid'])
    expect(run.json.unreferenced).toEqual([{ type: GRID, unreferenced: 0, revisions: 1 }])
  })

  it('goes with `unreferencedRevisions`, together with what only it refers to', async () => {
    const run = await record(edited, { unreferencedRevisions: 'drop' })
    expect(held(run)).toEqual([['open-text', 'draft-text'], undefined, undefined])
    expect(run.parts).toEqual([{ type: TEXT, count: 1 }])
    expect(run.json.unreferenced).toEqual([])
  })
})

it('gives a part an account that it refers to, as all that is kept does', async () => {
  const person = row('user--user', 'planter', { drupal_internal__uid: 5, name: 'Planted Name', preferred_langcode: 'en' })
  const run = await record(having({ [GRID]: [hidden(GRID, 'draft-grid', { field_by: { data: to('user--user', 'planter') } })], 'user--user': [person] }))
  expect(run.resources('user--user')).toMatchObject([{ id: 'planter', attributes: { name: 'user-5' } }])
  expect(run.everything()).not.toContain('Planted Name')
})
