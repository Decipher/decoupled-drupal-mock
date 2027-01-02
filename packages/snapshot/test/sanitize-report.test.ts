/** The contents report and the plan of the `record` command, against a small Drupal whose personal values are planted. */

import { afterEach, describe, expect, it } from 'vitest'
import { AI_USE_LINE, SANITIZATION } from '../src/ai-use'
import { closeServers } from './serve'
import { recordSiteOf, resource, row } from './sanitize-site'
import type { Row, Site } from './sanitize-site'

afterEach(closeServers)

const by = { uid: { data: { type: 'user--user', id: 'sam', meta: { drupal_internal__target_id: 7 } } } }
const editor = { roles: { data: [{ type: 'user_role--user_role', id: 'r', meta: { drupal_internal__target_id: 'editor' } }] } }
const sam: Row = {
  resource: resource('user--user', 'sam', { drupal_internal__uid: 7, name: 'Sam Planted', display_name: 'Sam Planted', mail: 'sam@planted.test', preferred_langcode: 'en', field_site: 'https://planted.test/sam' }, editor),
  visitor: resource('user--user', 'sam', { display_name: 'Sam Planted' }),
}
const none = (given: Row): Row => ({ ...given, visitor: 'none' })
const file = (id: string, url: string): Row => row('file--file', id, { uri: { url } })
const site: Site = {
  types: {
    'node--page': [
      row('node--page', 'a', { drupal_internal__nid: 1, title: 'By Sam Planted', body: 'Ask desk@planted.test', status: true }, { ...by, field_next: { data: { type: 'node--page', id: 'draft' } }, field_unread: { data: { type: 'node--page', id: 'unread' } }, field_gone: { data: { type: 'node--page', id: 'missing' } } }),
      none(row('node--page', 'draft', { drupal_internal__nid: 2, status: false })),
      none(row('node--page', 'hidden', { drupal_internal__nid: 3, status: true })),
    ],
    'acme_ledger--entry': [none(row('acme_ledger--entry', '1')), none(row('acme_ledger--entry', '2'))],
    'easy_email--default': [none(row('easy_email--default', 'mail'))],
    'key--key': [row('key--key', 'k')],
    'media--empty': [],
    'user--user': [sam],
    'file--file': [file('f', '/sites/default/files/a.png'), file('g', '/sites/default/files/sam-planted.png'), file('h', 'https://cdn.test/h.png'), file('i', '/sites/default/files/../x.png')],
  },
  more: { '/sites/default/files/a.png': { body: 'image' }, '/list': { body: { data: [resource('node--page', 'hidden'), resource('node--page', 'a')], meta: { count: 2 } } } },
}
const config = { routes: ['/list'], sanitize: { unpublished: 'roles', types: { 'key--*': 'keep' }, fields: { 'node--pages.title': 'keep' } }, skipTypes: ['media--*'] }

describe('the report', () => {
  it('is beside the snapshot and says what became of each type', async () => {
    const { code, out, beside, report } = await recordSiteOf(site, config)
    expect(code, out.join('\n')).toBe(0)
    expect(beside()).toContain('dump.report')
    const { json } = report()!
    expect(json).toMatchObject({ access: 'administrator', tool: expect.stringMatching(/^decoupled-drupal-mock-snapshot \d/) as string, date: expect.stringMatching(/^\d{4}-/) as string })
    expect(json.types).toEqual([
      { type: 'acme_ledger--entry', action: 'drop', why: 'no rule names it', read: 2, visible: 0, kept: 0 },
      { type: 'easy_email--default', action: 'drop', why: 'the built-in rule easy_email--*', kept: 0 },
      { type: 'file--file', action: 'seen', why: 'the built-in rule file--file', read: 4, visible: 4, kept: 4, left: { 'published and hidden from visitors': 0, unpublished: 0 }, unpublished: 0 },
      { type: 'key--key', action: 'keep', why: "the config's rule key--*", read: 1, visible: 1, kept: 1, left: { 'published and hidden from visitors': 0, unpublished: 0 }, unpublished: 0 },
      { type: 'media--empty', action: 'drop', why: '`skipTypes` of the config', kept: 0 },
      { type: 'node--page', action: 'permitted', why: 'no rule names it', read: 3, visible: 1, kept: 2, left: { 'published and hidden from visitors': 1, unpublished: 0 }, unpublished: 1 },
      { type: 'user--user', action: 'keep', why: 'the built-in rule user--user', read: 1, visible: 1, kept: 1, left: { 'published and hidden from visitors': 0, unpublished: 0 }, unpublished: 0 },
    ])
    expect(json.leftByDefault).toEqual([{ type: 'acme_ledger--entry', read: 2, keepWith: '"sanitize": { "types": { "acme_ledger--entry": "keep" } }' }])
  })

  it('says what was replaced, what looks personal and what is left', async () => {
    const { json } = (await recordSiteOf(site, config)).report()!
    expect(json.replaced).toContainEqual({ field: 'user--user.name', rule: 'user.name', resources: 2, answers: 0 })
    expect(json.invalid).toEqual([])
    expect(json.personal).toEqual([{ field: 'node--page.body', look: 'address', count: 1 }])
    expect(json.administratorOnly['user--user']).toEqual(['drupal_internal__uid', 'field_site', 'mail', 'name', 'preferred_langcode', 'roles'])
    expect(json.accounts).toEqual({ editor: ['user-7'] })
    expect(json.sweep.hits.replaced).toEqual({ 'node--page.title': 2 })
    expect(json.sweep.hits.file).toEqual({})
    expect(json.recordings).toMatchObject({ routesRewritten: 1, routesLeft: 0 })
    expect(json.files).toEqual({ mode: 'bundle', kept: 1, bytes: 5, placeholders: {}, left: { 'on another host': 1, 'outside the public files': 1, 404: 1 }, renamed: { files: 2, unknown: 2 } })
    expect(json.unusedRules).toEqual(['sanitize.fields.node--pages.title'])
    expect(json.outside).toEqual([{ field: 'node--page.field_unread', count: 1 }])
    expect(json.requests).toContainEqual({ method: 'GET', family: 'files', count: 2 })
  })

  it('warns of what the operator has to decide on', async () => {
    const { json } = (await recordSiteOf(site, { ...config, sanitize: { ...config.sanitize, users: { anonymise: false } } })).report()!
    expect(json.warnings.map((line) => line.split('.')[0])).toEqual([
      'With `sanitize', 'With `sanitize', 'The site was read as an administrator', 'Unpublished resources in the snapshot: 1', 'The config names no module with its version, so nothing tells whether the site has one that decides who reads a node, such as Group',
      'The config keeps types that are left out by default, as they can hold private data: key--key', 'Kept fields that look personal: 2', 'The field storage was not read, so rules by the type of a field were not used',
    ])
    expect(json.accounts).toEqual({ editor: ['the account 7'] })
  })

  it('counts the choices from a list that a rule could not replace, and warns of a rule of the config', async () => {
    const stored = (entity: string, field: string): Row => row('field_storage_config--field_storage_config', field, { entity_type: entity, field_name: field, field_storage_config_type: 'list_string' })
    const chooser = { ...sam, resource: { ...sam.resource, attributes: { ...sam.resource.attributes, field_diet: 'planted-diet' } } }
    const choosing: Site = { types: { 'node--page': [row('node--page', 'a', { field_mood: 'planted-mood' }, by)], 'user--user': [chooser], 'field_storage_config--field_storage_config': [stored('user', 'field_diet'), stored('node', 'field_mood')] } }
    const { report, resources } = await recordSiteOf(choosing, { sanitize: { fields: { 'node--page.field_mood': 'redact' } } })
    const { json, markdown } = report()!
    expect(resources('user--user')![0]!.attributes!.field_diet).toBe('planted-diet')
    expect(json.choices).toEqual([{ field: 'node--page.field_mood', rule: "the config's rule node--page.field_mood", count: 1 }, { field: 'user--user.field_diet', rule: 'user.*', count: 1 }])
    expect(json.warnings).toContainEqual(expect.stringMatching(/^The config has a rule to replace these fields, .*: node--page\.field_mood\. Set them to `null`/))
    expect(markdown).toContain('| `user--user.field_diet` | user.* | 1 |')
    expect(markdown).not.toContain('planted')
  })

  it('names the fields that a rule of the config keeps', async () => {
    const { json, markdown } = (await recordSiteOf(site, { ...config, sanitize: { ...config.sanitize, fields: { 'user--*.mail': 'keep', 'node--*.uid': 'keep' } } })).report()!
    expect(json.keptByRule).toEqual([{ field: 'node--page.uid', count: 1 }, { field: 'user--user.mail', count: 1 }])
    expect(json.replaced.map(({ field }) => field)).not.toContain('user--user.mail')
    expect(markdown).toContain('| `user--user.mail` | 1 |')
  })

  it('names a field that only an administrator reads, unless a visitor reads it in another language', async () => {
    const both = { drupal_internal__nid: 1, field_note: 'a', field_log: 'b' }
    const given = (langcode: string, seen: Record<string, unknown>): Row => ({ resource: resource('node--page', 'a', both), visitor: resource('node--page', 'a', seen), onlyIn: langcode })
    const { json } = (await recordSiteOf({ types: { 'node--page': [given('en', { drupal_internal__nid: 1 }), given('es', { drupal_internal__nid: 1, field_note: 'a' })] } })).report()!
    expect(json.administratorOnly).toEqual({ 'node--page': ['field_log'] })
  })

  it.each(['warnings', 'address', 'recordings', 'Canvas', 'default'])('is whole when an account has the name %s, which is a word of its own', async (name) => {
    const { code, out, report } = await recordSiteOf({ ...site, types: { ...site.types, 'user--user': [{ ...sam, resource: resource('user--user', 'sam', { ...sam.resource.attributes, name }, editor) }] } }, config)
    expect(code, out.join('\n')).toBe(0)
    const { json, markdown } = report()!
    expect(json.warnings.length).toBeGreaterThan(0)
    expect(json.profile).toBe('default')
    expect(json.recordings.routesRewritten).toBe(1)
    expect(markdown).toContain('| `node--page.body` | an email address in it | 1 |')
  })

  it('masks the names of the site that are keys', async () => {
    const role = { roles: { data: [{ type: 'user_role--user_role', id: 'r', meta: { drupal_internal__target_id: 'Friends of Sam Planted' } }] } }
    const { report } = await recordSiteOf({ ...site, types: { ...site.types, 'user--user': [{ ...sam, resource: { ...sam.resource, relationships: role } as Row['resource'] }] } }, config)
    expect(report()!.json.accounts).toEqual({ 'Friends of user-7': ['user-7'] })
  })

  it('says when the administrator read added nothing', async () => {
    const { json } = (await recordSiteOf({ types: { 'node--page': [row('node--page', 'a')] } }, {})).report()!
    expect(json.warnings).toContainEqual(expect.stringMatching(/^The administrator read added nothing.*scope.*roles/))
  })

  it('is the same in Markdown, and has no value of the site in either form', async () => {
    const { report, everything } = await recordSiteOf(site, config)
    const { json, markdown } = report()!
    for (const text of [markdown, JSON.stringify(json)]) expect(text).not.toMatch(/planted|http:|cdn/i)
    expect(markdown).toMatch(/^# What this snapshot holds\n\nMade by decoupled-drupal-mock-snapshot \d+\.\d+\.\d+/)
    expect(markdown).toContain('| `node--page.body` | an email address in it | 1 |')
    expect(markdown).toContain('| `node--page` | permitted | no rule names it | 3 | 1 | 2 | 1 published and hidden from visitors | 1 |')
    expect(markdown).toContain('- `sanitize.fields.node--pages.title`')
    expect(markdown).toContain('drafts that published content points at')
    expect(markdown).toContain('- Left out: 1, 404')
    expect(markdown).not.toMatch(/\n\n\n|\|\n[^|\n]/)
    expect(everything()).toContain('dump.report/report.md')
  })

  it('says before its first section that the rules are a best effort, and the run does not', async () => {
    const { report, out, code } = await recordSiteOf(site, config)
    expect(code).toBe(0)
    expect(report()!.markdown.split('\n## ')[0]).toContain(`\n\n${AI_USE_LINE}\n\n${SANITIZATION}\n\n`)
    expect(out.join('\n')).not.toContain('AI assistant')
  })

  it('of a visitor\'s reading says what that lacks', async () => {
    const failing = { ...site, more: { ...site.more, '/es/jsonapi/easy_email/default?page%5Blimit%5D=50': { status: 500, body: {} } } }
    const { report, out } = await recordSiteOf(failing, { sanitize: { types: { 'easy_email--*': 'keep' } } }, { visitor: true, requests: ['/jsonapi/user/user?sort=name'] })
    const { json, markdown } = report()!
    expect(json.access).toBe('visitor')
    expect(json.accounts).toEqual({ 'no role that was read': ['user-7'] })
    expect(json.recordings.requestsLeft.replaced + json.recordings.requestsLeft.dropped).toBe(1)
    expect(json.lacks).toEqual(expect.arrayContaining(['Everything that a visitor cannot read, such as most configuration.', expect.stringMatching(/^Types that a visitor reads nothing of: .*acme_ledger--entry/), 'Types whose collection the site failed to answer: easy_email--default']))
    expect(markdown).toContain('reading as a visitor')
    expect(out.at(-1)).toMatch(/requests/)
    expect(out.some((line) => /^Fields that were kept and look personal: 1\. .*dump\.report\/report\.md$/.test(line))).toBe(true)
  })

  it.each([['an administrator', false], ['a visitor', true]])('of %s\'s reading does not offer the anonymous account to sign in as', async (_, visitor) => {
    const nobody: Row = { resource: resource('user--user', 'nobody', { drupal_internal__uid: 0, name: '', display_name: 'Anonymous' }), visitor: resource('user--user', 'nobody', { display_name: 'Anonymous' }) }
    const comment = row('node--page', 'c', { status: true }, { uid: { data: { type: 'user--user', id: 'nobody', meta: { drupal_internal__target_id: 0 } } } })
    const both = await recordSiteOf({ types: { 'node--page': [...site.types['node--page']!, comment], 'user--user': [sam, nobody] } }, {}, { visitor })
    expect(both.resources('user--user')!.map(({ id }) => id)).toEqual(['nobody', 'sam'])
    expect(Object.values(both.report()!.json.accounts)).toEqual([['user-7']])
    expect(both.report()!.markdown).not.toContain('user-0')
    const alone = (await recordSiteOf({ types: { 'node--page': [comment], 'user--user': [nobody] } }, {}, { visitor })).report()!
    expect(alone.json.accounts).toEqual({})
    expect(alone.markdown).toContain('No account to sign in as was kept.')
  })

  it('has nothing to say of an empty site', async () => {
    const { report } = await recordSiteOf({ types: {} }, { languages: { en: '' }, hiddenFields: true })
    const { json, markdown } = report()!
    expect(json.types).toEqual([])
    expect(json.lacks).toHaveLength(2)
    expect(markdown).toContain('No type was read.')
  })

  it('is not made of a snapshot that is left as it was read', async () => {
    expect((await recordSiteOf(site, config, { unsanitized: true })).report()).toBeUndefined()
  })
})

describe('the plan', () => {
  it('asks for the index alone, and writes nothing', async () => {
    const { code, out, seen, beside } = await recordSiteOf(site, { ...config, sanitize: { ...config.sanitize, users: { named: [7], keep: 'all' } } }, { flags: ['--plan'], requests: ['/list'] })
    expect(code, out.join('\n')).toBe(0)
    expect([...new Set(seen.map(({ url }) => url))].sort()).toEqual(['/es/jsonapi', '/jsonapi'])
    expect(beside()).toEqual(['config.json', 'requests.txt'])
    expect(out).toEqual(expect.arrayContaining([
      'This is a plan. Nothing but the index was read, and nothing is written.', 'Read as: an administrator, then a visitor', 'Languages: en, es', 'Types: 7',
      '  acme_ledger--entry: decided after reading', '  easy_email--default: drop, the built-in rule easy_email--*', '  key--key: keep, the config\'s rule key--*', '  media--empty: drop, `skipTypes` of the config',
      'Accounts: all of them, and 1 that the config names. Their names and addresses are replaced.',
      '  The collections of 5 types in 2 languages, as the administrator and as a visitor', '  Paths of `routes`: 1', '  Lines of the requests file: 1', 'Warnings:',
    ]))
  })

  it('is given for a visitor, in one language', async () => {
    const { out } = await recordSiteOf({ types: {} }, { languages: { en: '' }, hiddenFields: true, sanitize: { users: { anonymise: false } } }, { visitor: true, flags: ['--plan'] })
    expect(out).toEqual(expect.arrayContaining(['Read as: a visitor', 'Accounts: the ones that kept content refers to. They keep their names and addresses.', '  The collections of 0 types in one language, as a visitor', '  A filter by each field of a type, and by the fields a reader cannot see']))
  })

  it('says when nothing is to be sanitized', async () => {
    const { out } = await recordSiteOf(site, {}, { flags: ['--plan'], unsanitized: true })
    expect(out).toContain('Nothing is sanitized.')
    expect(out).toContain('  Nothing is sanitized: the snapshot is a full copy of what the reader could read.')
    expect(out).toContain('  key--key')
  })

  it('refuses a config that a recording would', async () => {
    const { code, seen } = await recordSiteOf(site, { sanitize: { types: { 'consumer--consumer': 'keep' } } }, { flags: ['--plan'] })
    expect(code).toBe(1)
    expect(seen).toEqual([])
  })
})
