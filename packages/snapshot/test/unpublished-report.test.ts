/** What the report and the terminal say of unpublished content. Every value here is made up. */

import { afterEach, describe, expect, it } from 'vitest'
import type { Report } from '../src/sanitize/report'
import { soundsUnpublished } from '../src/sanitize/unpublished'
import { recordSiteOf, row, withDrafts } from './sanitize-site'
import type { Row, Site } from './sanitize-site'
import { closeServers } from './serve'

afterEach(closeServers)

const none = (given: Row): Row => ({ ...given, visitor: 'none' })
const byPlum = { uid: { data: { type: 'user--user', id: 'plum', meta: { drupal_internal__target_id: 5 } } } }
const node = (id: string, status: boolean, langcode = 'en'): Row => ({ ...row('node--article', id, { drupal_internal__nid: id.length, status, langcode, title: 'Planted title' }, byPlum), ...(status ? {} : { visitor: 'none' as const }) })
const draftOf = (type: string, id: string): Row => none(row(type, id, { status: false, langcode: 'en' }))
const role = (id: string, permissions: string[] = []): Row => none(row('user_role--user_role', `role-${id}`, { drupal_internal__id: id, permissions, dependencies: {} }))
const plum = row('user--user', 'plum', { drupal_internal__uid: 5, name: 'Planted Plum' }, { roles: { data: [{ type: 'user_role--user_role', id: 'role-writer', meta: { drupal_internal__target_id: 'writer' } }] } })
const site: Site = {
  types: {
    // The second list has the English copy of what is not translated.
    'node--article': [node('a', true), node('bb', false), { ...node('ccc', true), onlyIn: 'en' }, { ...node('ccc', false, 'es'), onlyIn: 'es' }],
    'media--image': [draftOf('media--image', 'm')],
    'comment--comment': [row('comment--comment', 'said', { status: true }), draftOf('comment--comment', 'held')],
    'acme_event--fair': [row('acme_event--fair', 'fair', { status: true }), draftOf('acme_event--fair', 'x'), draftOf('acme_event--fair', 'y')],
    'user--user': [plum],
    'user_role--user_role': ['anonymous', 'authenticated', 'writer', 'editor', 'chief'].map((id) => role(id)),
  },
  config: ['user_role--user_role'],
}
const drupal = (modules: Record<string, string>, core = '11.5.1') => ({ drupal: { core, profile: 'minimal', modules } })
const PATHAUTO = drupal({ pathauto: '1.0.0' })
const GROUP = drupal({ group: '3.0.0', domain: '2.0.0' })

type Options = Parameters<typeof recordSiteOf>[2]
const reportOf = async (config: Record<string, unknown> = {}, given: Site = site, options: Options = {}) => {
  const run = await recordSiteOf(given, withDrafts({ ...PATHAUTO, ...config }), options)
  expect(run.code, run.out.join('\n')).toBe(0)
  const { json, markdown } = run.report()!
  const [, section = ''] = markdown.split('## Unpublished content\n')
  return { ...run, json, markdown, said: json.unpublished, section: section.split('\n## ')[0]!, about: json.warnings.filter((line) => /unpublished|node access/i.test(line) && !/^With `(?:sanitize\.unpublished` on|keep` for)/.test(line)) }
}
const HELD = 'Unpublished resources in the snapshot: 3. Whoever has the files can read them, whatever the rules say. Set `sanitize.unpublished` to `drop` to leave them out.'

describe('the report on unpublished content', () => {
  it('counts each copy for the language it is in, and says whether a rule is for it', async () => {
    const { said, section, about } = await reportOf()
    expect(said.types).toEqual([
      { type: 'media--image', resources: 1, copies: { en: 1 }, rules: true },
      { type: 'node--article', resources: 2, copies: { en: 1, es: 1 }, rules: true },
    ])
    expect(section).toContain('| `node--article` | 1 en, 1 es | in the snapshot |')
    expect(about).toEqual([HELD])
  })

  it('names the types that no rule covers, with what was left out and the setting that keeps it', async () => {
    const { said, section } = await reportOf()
    expect(said.uncovered).toEqual([
      { type: 'acme_event--fair', left: 2, keepWith: '"sanitize": { "types": { "acme_event--fair": "keep" } }' },
      { type: 'comment--comment', left: 1, keepWith: '"sanitize": { "types": { "comment--comment": "keep" } }' },
    ])
    expect(section).toContain('No rule covers the unpublished resources of these types, so they were left out.\n\n| Type')
    expect(section).toContain('| `acme_event--fair` | 2 | `"sanitize"')
  })

  it('does not name a type whose own setting left them out', async () => {
    const { said } = await reportOf({ sanitize: { types: { 'comment--*': 'seen', 'acme_event--*': 'drop' } } })
    expect(said.uncovered).toEqual([])
    expect((await reportOf({ sanitize: { unpublished: 'drop' } })).said.uncovered).toEqual([])
  })

  it('warns of a type that is kept without a rule', async () => {
    const { said, section, about } = await reportOf({ sanitize: { types: { 'acme_event--*': 'keep' } } })
    expect(said.types[0]).toEqual({ type: 'acme_event--fair', resources: 2, copies: { en: 2 }, rules: false })
    expect(section).toContain('| `acme_event--fair` | 2 en | none |')
    expect(about[1]).toBe('No rule says who reads the unpublished resources of these types, which the config keeps: acme_event--fair. The mock shows them to any account that signs in.')
  })

  it('says what stays under `drop`, and why', async () => {
    const { said, about } = await reportOf({ sanitize: { unpublished: 'drop' } })
    expect(said).toMatchObject({ setting: 'drop', types: [{ type: 'node--article', resources: 1, copies: { es: 1 } }] })
    expect(about).toEqual(['Unpublished resources in the snapshot: 1. `sanitize.unpublished` is `drop`, which is the default, and they stay as they are published in another language or as the config keeps their type. Whoever has the files can read them. Set a type to `drop` to leave all of it out.'])
  })

  it('says what showed Content Moderation, whose answers the rules are from and what the config adds', async () => {
    const plain = await reportOf()
    expect(plain.said).toMatchObject({ setting: 'roles', added: [], moderation: [], core: '11.5.1', probed: '11.5.1' })
    expect(plain.section).toContain('Content Moderation was not found, so no rule is for the permission `view any unpublished content`.')
    expect(plain.section).toContain('The rules are from the answers of Drupal 11.5.1.')
    const { said, section } = await reportOf({ ...drupal({ content_moderation: '11.6.0' }, '11.6.0'), sanitize: { unpublished: { node: { read: [{ permissions: ['see plums'] }] } } } })
    expect(said).toMatchObject({ added: ['node'], moderation: ['the module list names it'], core: '11.6.0' })
    expect(section).toContain('The site has Content Moderation: the module list names it.')
    expect(section).toContain('The rules are from the answers of Drupal 11.5.1, and the site has 11.6.0.')
    expect(section).toContain('The config adds to the rules for: node.')
  })

  it('has nothing to say of a site without any', async () => {
    const { said, section, about } = await reportOf({}, { types: { 'node--article': [node('a', true)], 'user--user': [plum] } })
    expect(said).toMatchObject({ types: [], uncovered: [], noAuthor: false })
    expect(section).toContain('None is in the snapshot.')
    expect(about).toEqual([])
  })

  it('has none for a visitor', async () => {
    const { said, about } = await reportOf({}, site, { visitor: true })
    expect(said).toMatchObject({ types: [], uncovered: [] })
    expect(about).toEqual([])
  })

  it('goes to the terminal as well, and has no value of the site', async () => {
    const { out, everything, about, json, markdown } = await reportOf(GROUP)
    expect(about.length).toBe(3)
    for (const line of about) expect(out).toContain(line)
    expect([JSON.stringify(json), markdown, ...out].join()).not.toMatch(/planted/i)
    expect(everything()).toContain(about[0])
  })
})

describe('the report on what turned it on', () => {
  const ON = 'The config turned this on with `sanitize.unpublished`. Whoever gets the snapshot can read every draft in it.'
  const OUT = 'Unpublished content is left out by default. Set `sanitize.unpublished` to `roles` to keep it, with the rules for who reads it.'

  it('says that the config did, and warns of it at its top', async () => {
    const { section, json } = await reportOf()
    expect(section.trimStart().startsWith(ON)).toBe(true)
    expect(json.warnings[0]).toMatch(/^With `sanitize\.unpublished` on, /)
  })

  it('says how to turn it on where it is left out, and neither to a visitor', async () => {
    const { section } = await reportOf({ sanitize: { unpublished: undefined } })
    expect(section).toContain(OUT)
    expect(section).not.toContain(ON)
    const { section: open } = await reportOf({}, site, { visitor: true })
    for (const line of [ON, OUT]) expect(open).not.toContain(line)
  })
})

describe('the report on the permissions of the roles', () => {
  const holding = (...roles: Row[]): Site => ({ ...site, types: { ...site.types, 'user_role--user_role': roles } })
  const unknownIn = (names: string) => `No rule in the snapshot uses these permissions, which roles of the site hold and whose names are like those for reading unpublished content: ${names}. The rules can let an account read less than the site does, or more. Add one that lets an account read such content to \`sanitize.unpublished\`.`
  const drafts = holding(role('writer', ['access content', 'view own unpublished content', 'view latest version', 'post comments']), role('editor', ['view latest version', 'view article revisions', 'view any article drafts']))

  it('names the ones that the rules go by, and those that no rule uses with the roles that hold them', async () => {
    const { said, section, about, out } = await reportOf({}, drafts)
    expect(said.permissions).toEqual({
      checked: true,
      understood: ['access content', 'view own unpublished content'],
      unknown: [{ permission: 'view any article drafts', roles: ['editor'] }, { permission: 'view article revisions', roles: ['editor'] }, { permission: 'view latest version', roles: ['editor', 'writer'] }],
    })
    expect(section).toContain('Roles of the site hold these permissions, which the rules go by: `access content`, `view own unpublished content`.')
    expect(section).toContain('| `view latest version` | `editor`, `writer` |')
    expect(about).toContain(unknownIn('`view any article drafts`, `view article revisions`, `view latest version`'))
    expect(out).toContain(unknownIn('`view any article drafts`, `view article revisions`, `view latest version`'))
    expect(out).toContain('Permissions that roles hold and the rules for unpublished content go by: `access content`, `view own unpublished content`.')
  })

  it('takes one that a rule of the config uses for understood', async () => {
    const { said } = await reportOf({ sanitize: { unpublished: { node: { read: [{ permissions: ['view any article drafts'] }] } } } }, drafts)
    expect(said.permissions.understood).toContain('view any article drafts')
    expect(said.permissions.unknown.map(({ permission }) => permission)).toEqual(['view article revisions', 'view latest version'])
  })

  it('does not name one of a built-in rule that no kept type needs', async () => {
    const { said } = await reportOf({}, holding(role('writer', ['view unpublished block content'])))
    expect(said.permissions).toEqual({ checked: true, understood: [], unknown: [] })
  })

  it('says when no role was read, and when none holds a permission of the rules', async () => {
    const { 'user_role--user_role': _roles, ...types } = site.types
    expect((await reportOf({}, { types })).section).toContain('No role was read, so nothing tells which permissions the site gives.')
    expect((await reportOf()).section).toContain('No role that was read lists a permission that the rules go by.')
  })

  it('says nothing of them where unpublished content is left out', async () => {
    const { said, about } = await reportOf({ sanitize: { unpublished: 'drop' } }, { ...drafts, types: { ...drafts.types, 'node--article': [node('a', true), node('bb', false)] } })
    expect(said.permissions).toEqual({ checked: true, understood: [], unknown: [] })
    expect(about).toEqual([])
  })

  it('goes by the name of a permission', () => {
    const like = ['view any unpublished article content', 'view latest version', 'view all revisions', 'view article revisions', 'view term revisions in tags', 'view any image media revisions', 'view any basic block content history', 'read all drafts']
    for (const name of like) expect(soundsUnpublished(name), name).toBe(true)
    for (const name of ['access content', 'revert all revisions', 'use editorial transition create_new_draft', 'use editorial transition draft', 'delete article revisions', 'view own order history', 'administer nodes']) expect(soundsUnpublished(name), name).toBe(false)
  })
})

describe('the report on the accounts', () => {
  const rolesOf = ({ json }: { json: Report }) => json.rolesWithoutAccount

  it('names the roles that no kept account has', async () => {
    const some = await reportOf()
    expect(rolesOf(some)).toEqual(['chief', 'editor'])
    expect(some.markdown).toContain('No kept account has these roles: `chief`, `editor`. Put the internal id of one that does in `sanitize.users.named` to test as it.')
    expect(rolesOf(await reportOf({}, { types: { ...site.types, 'user_role--user_role': [role('writer')] } }))).toEqual([])
  })

  it('says when no account can be the author of what is unpublished', async () => {
    const { said, section, json } = await reportOf({ sanitize: { users: { keep: 'none' } } })
    expect(said.noAuthor).toBe(true)
    expect(rolesOf({ json })).toEqual(['chief', 'editor', 'writer'])
    expect(section).toContain('No account was kept, so none is the author of anything. A rule for the author of a resource holds for nobody.')
    expect((await reportOf()).said.noAuthor).toBe(false)
  })
})

describe('the report on types that are left out whole', () => {
  const hiddenFrom = (type: string, id: string, status: boolean): Row => none(row(type, id, { status, langcode: 'en' }))
  const closed: Site = { types: {
    ...site.types,
    'node--article': [node('a', true)],
    'node--order': [hiddenFrom('node--order', 'o1', true), hiddenFrom('node--order', 'o2', false), hiddenFrom('node--order', 'o3', false)],
    'node--letter': [hiddenFrom('node--letter', 'l1', true)],
  } }
  const WHOLE = 'Types left out whole, as a visitor reads nothing of them, that have unpublished content: node--order (2 of 3). `sanitize.unpublished` keeps none of it. Set a type to `permitted` in `sanitize.types` to have it follow that setting.'

  it('names the ones with unpublished content, and does not pass them over in the count of nodes', async () => {
    const { said, section, about } = await reportOf(GROUP, closed)
    expect(said.leftWhole).toEqual([{ type: 'node--order', read: 3, unpublished: 2 }])
    expect(about).toContain(WHOLE)
    expect(section).toContain(WHOLE)
    expect(about).toContainEqual(expect.stringContaining('Unpublished nodes left out: 0, beside the ones of types that are left out whole.'))
  })

  it('has none once the setting that it names is there', async () => {
    const { said, about } = await reportOf({ sanitize: { types: { 'node--order': 'permitted' } } }, closed)
    expect(said.leftWhole).toEqual([])
    expect(said.types).toContainEqual({ type: 'node--order', resources: 2, copies: { en: 2 }, rules: true })
    expect(about).toEqual([HELD])
  })

  it('has none where the config leaves out a type, or all that is unpublished', async () => {
    expect((await reportOf({ sanitize: { types: { 'node--order': 'drop' } } }, closed)).said.leftWhole).toEqual([])
    expect((await reportOf({ sanitize: { unpublished: 'drop' } }, closed)).said.leftWhole).toEqual([])
  })
})

describe('the report on node access modules', () => {
  it('names the ones it found, and what was left out for them', async () => {
    const { said, about, section } = await reportOf(GROUP)
    expect(said.nodeAccess).toEqual({ modules: ['domain', 'group'], checked: true, setting: 'drop', left: 1 })
    expect(about[1]).toBe('The module list names domain and group. Such a module decides who reads a node, and a snapshot cannot hold its rules. Unpublished nodes left out: 1. Set `sanitize.unpublishedWithNodeAccess` to `keep` to keep them with the built-in rules.')
    expect(section).toContain(about[1])
  })

  it('warns that the rules can differ from the site\'s where the nodes are kept', async () => {
    const differ = 'The module list names domain and group. Such a module decides who reads a node, and the snapshot has the built-in rules for the unpublished ones that it holds. The site can refuse a node that the mock shows, and the other way around.'
    expect((await reportOf({ ...GROUP, sanitize: { unpublishedWithNodeAccess: 'keep' } })).about[1]).toBe(differ)
    expect((await reportOf({ ...GROUP, sanitize: { types: { 'node--*': 'keep' } } })).about[1]).toBe(differ)
    // Those of another type are left out, which is said as well.
    const some: Site = { types: { ...site.types, 'node--article': [node('bb', false)], 'node--page': [draftOf('node--page', 'p')] } }
    const { said, about, section } = await reportOf({ ...GROUP, sanitize: { types: { 'node--article': 'keep' } } }, some)
    expect(said.nodeAccess.left).toBe(1)
    expect(about.slice(1)).toEqual([expect.stringContaining('Unpublished nodes left out: 1.'), differ])
    expect(section).toContain(differ)
  })

  it('says nothing of it where the config leaves out what is unpublished', async () => {
    const { about } = await reportOf({ ...GROUP, sanitize: { unpublished: 'drop' } }, { types: { 'node--article': [node('bb', false)], 'user--user': [plum] } })
    expect(about).toEqual([])
  })

  it('says when there was no module list to check', async () => {
    const { said, about, section, ids } = await reportOf(drupal({})).then((run) => ({ ...run, ids: run.resources('node--article')!.map(({ id }) => id) }))
    expect(ids).toEqual(['a', 'bb', 'ccc'])
    expect(said.nodeAccess).toEqual({ modules: [], checked: false, setting: 'drop', left: 0 })
    expect(about[1]).toBe('The config names no module with its version, so nothing tells whether the site has one that decides who reads a node, such as Group. The rules for unpublished nodes can then differ from the site\'s. Set `composerDir`, or list the modules in `drupal.modules`.')
    expect(section).toContain(about[1])
    expect((await reportOf()).section).toContain('No node access module is in the module list.')
  })
})
