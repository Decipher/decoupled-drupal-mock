/** The `diff` command, over snapshots written by hand. */

import { renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { CANVAS_BAD_REQUEST, CANVAS_NOT_FOUND } from 'decoupled-drupal-mock'
import { describe, expect, it } from 'vitest'
import type { Findings } from '../src/compare/findings'
import { finished, runOn } from './finished'
import type { Files } from './finished'

const article = (nid: number, attributes: Files = {}, relationships: Files = {}) => ({ type: 'node--article', id: `00000000-0000-4000-8000-00000000000${nid}`, attributes: { drupal_internal__nid: nid, title: `Article ${nid}`, status: true, ...attributes }, relationships })
const index = (...types: string[]) => ({ links: Object.fromEntries(types.map((type) => [type, { href: `https://drupal.invalid/jsonapi/${type.replace('--', '/')}` }])) })
const ARTICLES = 'resources/en/node--article.json.gz'
const ROUTES = 'recorded/routes.json.gz'
const ACCESS = 'access/en.json.gz'
const answer = (status: number, body: unknown = {}) => ({ status, headers: {}, body })
const drupal = (core: string, modules: Files = {}, more: Files = {}) => ({ drupal: { core, profile: 'minimal', modules, ...more } })

/** What `diff --format json` finds. */
const found = async (from: string, to: string, ...flags: string[]): Promise<Findings> => JSON.parse((await runOn('diff', from, to, '--format', 'json', ...flags)).text) as Findings
const parts = (markdown: string) => {
  const [, shape, content] = /## Shape\n\n([\s\S]*?)(?:\n\n## Content\n\n([\s\S]*))?$/.exec(markdown.trim())!
  return { shape: shape!.trim(), content: content?.trim() }
}

describe('the diff command', () => {
  it('names a module with its old and new versions', async () => {
    const { code, text, err } = await runOn('diff', finished({}, drupal('11.4.6', { graphql: '4.14.0', simple_oauth: '6.1.1' })), finished({}, drupal('11.5.1', { simple_oauth: '6.1.3', druxt: '1.3.1' }, { patches: { druxt: ['A fix'] } })))
    expect({ code, err }).toEqual({ code: 0, err: [] })
    expect(parts(text)).toEqual({ shape: '### Drupal\n\n- Core: 11.4.6 to 11.5.1\n- Added modules: druxt 1.3.1\n- Removed modules: graphql 4.14.0\n- Updated modules: simple_oauth 6.1.1 to 6.1.3\n- The patches changed: druxt', content: 'No change.' })
  })

  it.each([[0], [1]])('exits 1 and says which path is no snapshot, given at %i', async (at) => {
    const paths = [finished(), finished()]
    rmSync(join(paths[at]!, 'manifest.json'))
    expect(await runOn('diff', ...paths)).toMatchObject({ code: 1, out: [], err: [`${paths[at]} has no manifest.json, so it is no finished snapshot.`] })
  })

  it('exits 1 for a snapshot that lacks a file, as its types would read as removed', async () => {
    const half = finished({ [ARTICLES]: [article(1)] })
    rmSync(join(half, ARTICLES))
    expect(await runOn('diff', finished(), half)).toMatchObject({ code: 1, err: [`${half} lacks 1 of the files its manifest lists, so it is no whole snapshot. Get another copy.`] })
  })

  it('exits 1 for a listed file that is a link to nothing, and takes a link to the file', async () => {
    const [from, to] = [finished({ [ARTICLES]: [article(1)] }), finished({ [ARTICLES]: [article(1)] })]
    const elsewhere = `${to}.elsewhere`
    renameSync(join(to, ARTICLES), elsewhere)
    symlinkSync('/nowhere/at-all', join(to, ARTICLES))
    expect(await runOn('diff', from, to, '--exit-code')).toMatchObject({ code: 1, out: [], err: [`${to} lacks 1 of the files its manifest lists, so it is no whole snapshot. Get another copy.`] })
    rmSync(join(to, ARTICLES))
    symlinkSync(elsewhere, join(to, ARTICLES))
    expect(await runOn('diff', from, to, '--exit-code')).toMatchObject({ code: 0, err: [] })
  })

  it('exits 1 at a damaged file and quotes none of it', async () => {
    const damaged = finished({ 'index/en.json': {} })
    writeFileSync(join(damaged, 'index/en.json'), '{"hush": hush}')
    const { code, out, err } = await runOn('diff', finished(), damaged)
    expect({ code, out, err }).toEqual({ code: 1, out: [], err: [`${join(damaged, 'index/en.json')} cannot be read. Record it again, or get another copy.`] })
  })

  it.each([
    [['diff'], '`diff` needs two snapshots.'],
    [['diff', 'a'], '`diff` needs two snapshots.'],
    [['diff', 'a', 'b', 'c'], '`diff` takes two snapshots, and 3 were given.'],
    [['diff', 'a', 'b', '--format'], 'The option --format needs a value: markdown or json.'],
    [['diff', 'a', 'b', '--format=yaml'], 'The option --format needs a value: markdown or json.'],
    [['diff', 'a', 'b', '--strict'], '`diff` does not take the option --strict.'],
    [['diff', 'a', 'b', '--shape=no'], 'The option --shape takes no value.'],
  ])('exits 1 for %j', async (argv, message) => {
    expect(await runOn(...argv)).toMatchObject({ code: 1, out: [], err: [message, expect.stringContaining('Usage:')] })
  })

  it('takes the format with a space or an equals sign, before the snapshots or after', async () => {
    const [from, to] = [finished(), finished()]
    const asked = await Promise.all([['--format', 'json', from, to], [from, to, '--format=json'], [from, '--format', 'json', to]].map((argv) => runOn('diff', ...argv)))
    expect(new Set(asked.map(({ text }) => text)).size).toBe(1)
    expect(JSON.parse(asked[0]!.text)).toMatchObject({ shape: { changed: false } })
    expect((await runOn('diff', from, to, '--format', 'markdown')).text).toBe((await runOn('diff', from, to)).text)
  })
})

describe('an article that an editor published', () => {
  const access = (...visible: string[]) => ({ 'node--article': { visible, hidden: ['revision_log'] } })
  const lookup = (nid: number) => `GET /router/translate-path?path=%2Fnode%2F${nid}`
  const before = () => finished({ 'index/en.json': index('node--article'), [ARTICLES]: [article(1), article(2, { status: false })], [ACCESS]: access(article(1).id), [ROUTES]: { [lookup(1)]: answer(200), [lookup(2)]: answer(403) } })
  const after = () => finished({ 'index/en.json': index('node--article'), [ARTICLES]: [article(1), article(2), article(3, { status: false })], [ACCESS]: access(article(1).id, article(2).id), [ROUTES]: { [lookup(1)]: answer(200), [lookup(2)]: answer(200), [lookup(3)]: answer(403) } })

  it('is no change of the shape, and is counted in the content', async () => {
    const { shape, content } = parts((await runOn('diff', before(), after())).text)
    expect(shape).toBe('No change.')
    expect(content).toContain('| `node--article` | 2 to 3: 1 added, 1 changed (`status`) |')
    expect(content).toContain('- `node--article`, en: added 3 (Article 3). changed 2 (Article 2)')
    expect(content).toContain('### Visitor access\n\n- en: which resources a visitor may read changed for `node--article`')
    expect(content).toContain(`- \`${lookup(2)}\`: 403 to 200`)
    expect(content).toContain(`- 1 added: \`${lookup(3)}\``)
  })

  it('prints the shape alone with --shape', async () => {
    expect((await runOn('diff', before(), after(), '--shape')).text.trim()).toBe('## Shape\n\nNo change.')
    expect(await found(before(), after(), '--shape')).not.toHaveProperty('content')
  })

  it('does not fail --exit-code', async () => {
    expect(await runOn('diff', before(), after(), '--shape', '--exit-code')).toMatchObject({ code: 0, err: [] })
  })
})

describe('the links of the index that are no type', () => {
  const at = (path: string, ...rel: string[]) => ({ href: `https://drupal.invalid${path}`, ...(rel.length ? { meta: { linkParams: { rel } } } : {}) })
  const withLinks = (links: Files, manifest: Files = {}) => finished({ 'index/en.json': { links: { self: at('/jsonapi'), ...index('node--article').links, ...links } } }, manifest)
  const none = { added: [], removed: [], changed: [] }

  it('are a change of the shape under a heading of their own, by name alone', async () => {
    const from = withLinks({ 'log-out': at('/user/logout'), 'menu_items--old': at('/jsonapi/menu_items/old', 'menu_items'), help: at('/help') })
    const to = withLinks({ 'log-out': at('/leave'), 'menu_items--main': at('/jsonapi/menu_items/main', 'menu_items'), help: at('/help'), currency: at('/jsonapi/currencies') })
    const { shape } = await found(from, to)
    expect(shape).toMatchObject({ changed: true, types: { en: { added: ['currency'], removed: [], moved: [] } }, links: { en: { added: ['menu_items--main'], removed: ['menu_items--old'], changed: ['log-out'] } } })
    const { code, text } = await runOn('diff', from, to, '--shape', '--exit-code')
    expect(code).toBe(1)
    expect(text).toContain('### Resource types\n\n- en: added `currency`\n\n### Other links of the index\n\n- en: added `menu_items--main`\n- en: removed `menu_items--old`\n- en: changed `log-out`')
    expect(text).not.toMatch(/logout|leave/)
  })

  it('are no change where they are the same', async () => {
    const links = { 'log-out': at('/user/logout') }
    expect((await found(withLinks(links), withLinks(links))).shape).toMatchObject({ changed: false, types: {}, links: {} })
  })

  it('are told by a relation that is new on the same address too', async () => {
    expect((await found(withLinks({ help: at('/help') }), withLinks({ help: at('/help', 'about') }))).shape.links).toEqual({ en: { ...none, changed: ['help'] } })
  })

  it('are told from types below an origin with a path', async () => {
    const manifest = { origin: 'https://drupal.invalid/site' }
    const { shape } = await found(withLinks({}, manifest), withLinks({ 'node--page': at('/site/es/jsonapi/node/page'), 'log-out': at('/site/user/logout') }, manifest))
    expect(shape).toMatchObject({ types: { en: { added: ['node--page'] } }, links: { en: { ...none, added: ['log-out'] } } })
  })
})

describe('a change of the shape', () => {
  it('fails --exit-code with 1, and names the type and the fields that an update renamed', async () => {
    const from = finished({ [ARTICLES]: [article(1, { field_summary: 'a' }), article(2, { field_summary: null })] })
    const to = finished({ [ARTICLES]: [article(1, { field_teaser: 'a' }), article(2, { field_teaser: null })] })
    const { code, text, err } = await runOn('diff', from, to, '--shape', '--exit-code')
    expect({ code, err }).toEqual({ code: 1, err: ['The shape of the API changed, and `--exit-code` was given.'] })
    expect(parts(text)).toEqual({ shape: '### Fields\n\n- `node--article`: added `field_teaser`. removed `field_summary`', content: undefined })
    const json = await runOn('diff', from, to, '--format', 'json', '--exit-code')
    expect(json.code).toBe(1)
    expect((JSON.parse(json.text) as Findings).shape).toMatchObject({ changed: true, fields: { 'node--article': { added: ['field_teaser'], removed: ['field_summary'], kinds: {} } } })
    expect((await runOn('diff', from, to)).code).toBe(0)
  })

  it.each<[string, unknown, unknown, object]>([
    ['a string that became a number', '5', 5, { from: ['string'], to: ['number'] }],
    ['a value that became a list', 'a', ['a'], { from: ['string'], to: ['array'] }],
    ['an object that became a boolean', { value: 'a' }, true, { from: ['object'], to: ['boolean'] }],
  ])('has %s', async (_, a, b, kinds) => {
    const from = finished({ [ARTICLES]: [article(1, { field_a: a }), article(2, { field_a: a })] })
    const to = finished({ [ARTICLES]: [article(1, { field_a: a }), article(2, { field_a: b })] })
    expect((await found(from, to)).shape.fields).toEqual({ 'node--article': { added: [], removed: [], kinds: { field_a: { from: (kinds as { from: string[] }).from, to: [...(kinds as { from: string[] }).from, ...(kinds as { to: string[] }).to].sort() } } } })
    const all = finished({ [ARTICLES]: [article(1, { field_a: b })] })
    expect((await found(from, all)).shape.fields).toEqual({ 'node--article': { added: [], removed: [], kinds: { field_a: kinds } } })
    expect((await runOn('diff', from, all, '--shape')).text).toContain(`- \`node--article\`: \`field_a\` was ${(kinds as { from: string[] }).from[0]} and is ${(kinds as { to: string[] }).to[0]}`)
  })

  it.each<[string, unknown, unknown]>([['nothing', null, 'a'], ['an empty list, which PHP writes for an empty map too', [], { a: 1 }]])('has no kind for %s', async (_, a, b) => {
    const { shape } = await found(finished({ [ARTICLES]: [article(1, { field_a: a })] }), finished({ [ARTICLES]: [article(1, { field_a: b })] }))
    expect(shape.changed).toBe(false)
  })

  it('has a relationship that went from one target to a list, even an empty one', async () => {
    const one = { field_tag: { data: { type: 'taxonomy_term--tags', id: 't' } } }
    const { shape } = await found(finished({ [ARTICLES]: [article(1, {}, one)] }), finished({ [ARTICLES]: [article(1, {}, { field_tag: { data: [] } })] }))
    expect(shape.fields['node--article']!.kinds).toEqual({ field_tag: { from: ['reference'], to: ['list of references'] } })
    expect((await found(finished({ [ARTICLES]: [article(1, {}, { field_tag: { data: null } })] }), finished({ [ARTICLES]: [article(1, {}, one)] }))).shape.changed).toBe(false)
  })

  it('has no fields of a type that one side has no resource of, nor of one that nobody could read', async () => {
    const ghost = { type: 'node--article', id: 'p', attributes: { title: 'x' } }
    expect((await found(finished({ [ARTICLES]: [] }), finished({ [ARTICLES]: [article(1)] }))).shape.changed).toBe(false)
    expect((await found(finished({ [ARTICLES]: [ghost], [ACCESS]: { 'node--article': { visible: [], phantom: ['p'] } } }), finished({ [ARTICLES]: [article(1)] }))).shape.changed).toBe(false)
  })

  describe('of what the administrator is refused', () => {
    const ACCOUNTS = 'accounts.json.gz'
    const ids = [1, 2].map((nid) => article(nid).id)
    const TYPE = 'node--article'
    /** A snapshot of two articles, the second of which the administrator is refused. */
    const refusing = (visitor: Files, account?: Files) => finished({ [ARTICLES]: [article(1), article(2)], [ACCESS]: { [TYPE]: { phantom: [ids[1]], ...visitor } }, ...(account ? { [ACCOUNTS]: { ann: { en: { [TYPE]: account } } } } : {}) })
    const access = async (from: string, to: string) => (await found(from, to)).shape.access

    it('has a visitor that no longer reads one, whose access named it', async () => {
      expect(await access(refusing({ visible: ids }), refusing({ visible: [ids[0]] }))).toEqual({ visitor: { en: [TYPE] }, accounts: [] })
    })

    it('has nothing where the access names what a visitor reads already, as one that it does not name is refused', async () => {
      expect(await access(refusing({}), refusing({ visible: [ids[0]] }))).toEqual({ visitor: {}, accounts: [] })
      expect(await access(refusing({}), refusing({ visible: ids }))).toEqual({ visitor: { en: [TYPE] }, accounts: [] })
    })

    it('goes by an account\'s own access for what that account reads', async () => {
      const none = { visible: [ids[0]] }
      expect(await access(refusing(none, { visible: ids }), refusing(none, { visible: [ids[0]] }))).toEqual({ visitor: {}, accounts: ['ann'] })
      // An account without a list of its own reads everything but that one.
      expect(await access(refusing(none, { omitted: [ids[1]] }), refusing(none, { visible: [ids[0]] }))).toEqual({ visitor: {}, accounts: [] })
      expect(await access(refusing(none, { omitted: [ids[1]] }), refusing(none, { visible: ids }))).toEqual({ visitor: {}, accounts: ['ann'] })
    })
  })

  it('has the types of the index by language, and the ones whose path changed', async () => {
    const from = finished({ 'index/en.json': index('node--article', 'menu--menu', 'node--page') })
    const to = finished({ 'index/en.json': { links: { ...index('node--article', 'view--view').links, 'node--page': { href: 'https://drupal.invalid/jsonapi/pages' } } } })
    expect(parts((await runOn('diff', from, to)).text).shape).toBe('### Resource types\n\n- en: added `view--view`\n- en: removed `menu--menu`\n- en: another path for `node--page`')
  })

  it('has the languages, and does not count the types of one that is new', async () => {
    const languages = (given: Files, defaultLanguage = 'en') => ({ languages: given, defaultLanguage })
    const types = { 'index/en.json': index('node--article') }
    const { shape } = await found(finished(types, languages({ en: '', fr: 'fr', nl: 'nl' })), finished({ ...types, 'index/es.json': index('node--article') }, languages({ en: '', es: 'es', nl: 'be' }, 'es')))
    expect(shape.languages).toEqual({ added: ['es'], removed: ['fr'], prefixes: { nl: { from: 'nl', to: 'be' } }, default: { from: 'en', to: 'es' } })
    expect(shape.types).toEqual({})
    expect(parts((await runOn('diff', finished(types, languages({ en: '', fr: 'fr', nl: 'nl' })), finished({ ...types, 'index/es.json': index('node--article') }, languages({ en: '', es: 'es', nl: 'be' }, 'es')))).text).shape)
      .toBe('### Languages\n\n- Default language: en to es\n- Added es\n- Removed fr\n- The prefix of nl: `/nl` to `/be`')
  })

  it.each<[string, Files, Files]>([
    ['a type that a visitor may no longer list', {}, { forbidden: true }],
    ['a field that a visitor may no longer read', { hidden: ['a'] }, { hidden: ['a', 'title'] }],
    ['a type that a visitor may no longer filter', {}, { unfilterable: true }],
    ['a resource that a visitor may no longer read and that is as it was', {}, { visible: [] }],
    ['another rule for unpublished content', { unpublished: { read: [{ permissions: ['a'] }] } }, { unpublished: { read: [{ permissions: ['b'] }] } }],
  ])('has %s', async (_, a, b) => {
    const [from, to] = [a, b].map((entry) => finished({ [ARTICLES]: [article(1)], [ACCESS]: { 'node--article': entry } }))
    expect((await found(from!, to!)).shape.access).toEqual({ visitor: { en: ['node--article'] }, accounts: [] })
    expect(parts((await runOn('diff', from!, to!)).text).shape).toBe('### Visitor access\n\n- en: what a visitor may read changed for `node--article`')
  })

  it('takes a snapshot with no rules for a visitor for one where a visitor reads everything, as the recorder writes it', async () => {
    const [open, closed] = [finished({ [ARTICLES]: [article(1)] }), finished({ [ARTICLES]: [article(1)], [ACCESS]: { 'node--article': { forbidden: true } } })]
    for (const [from, to] of [[open, closed], [closed, open]]) expect((await found(from!, to!)).shape.access.visitor).toEqual({ en: ['node--article'] })
  })

  it('has an account whose access changed, and not one that was read on one side alone', async () => {
    const accounts = (given: Files) => finished({ [ARTICLES]: [article(1)], 'accounts.json.gz': given })
    const open = { en: { 'node--article': {} } }
    const { shape, content } = await found(accounts({ 3: open, 4: open, 5: open }), accounts({ 3: { en: { 'node--article': { forbidden: true } } }, 4: { en: { 'node--article': { withheld: { x: ['mail'] } } } }, 6: open }))
    expect(shape.access.accounts).toEqual(['3'])
    expect(content!.access.accounts).toEqual(['4', '5', '6'])
    const { text } = await runOn('diff', accounts({ 3: open }), accounts({ 3: { en: { 'node--article': { forbidden: true } } } }))
    expect(parts(text).shape).toBe('### Account access\n\n- What the accounts with these ids may read changed: 3')
  })

  it('has the types whose filter paths changed, those of hidden fields too', async () => {
    const filters = (refused: string[], state: string) => finished({ 'filters.json.gz': { 'node--article': { refused }, 'node--page': {}, hiddenFields: { 'user--user': { visitor: { mail: { state } } } } } })
    const { shape } = await found(filters([], 'refused'), filters(['title'], 'empty'))
    expect(shape.filters).toEqual({ types: ['node--article'], hiddenFields: ['user--user'] })
    expect(parts((await runOn('diff', filters([], 'refused'), filters(['title'], 'empty'))).text).shape)
      .toBe('### Filter paths\n\n- What Drupal answers a filter on changed for `node--article`\n- What Drupal answers a filter on a field that a reader cannot see changed for `user--user`')
  })

  it('takes the keys of an object in any order, and not the items of a list', async () => {
    const snapshot = (specifiers: Files, body: Files) => finished({ 'filters.json.gz': { 'node--article': { specifiers } }, [ARTICLES]: [article(1, { body })] })
    const from = snapshot({ uid: ['id', 'name'], field_tags: ['id'] }, { value: 'A', format: 'plain' })
    const { shape, content } = await found(from, snapshot({ field_tags: ['id'], uid: ['id', 'name'] }, { format: 'plain', value: 'A' }))
    expect([shape.changed, content!.resources]).toEqual([false, []])
    const other = await found(from, snapshot({ uid: ['name', 'id'], field_tags: ['id'] }, { value: 'A', format: 'plain', summary: '' }))
    expect([other.shape.filters.types, other.content!.resources[0]!.fields]).toEqual([['node--article'], { body: 1 }])
  })

  it('has a router lookup with another status, unless a resource came, went, was published or got another path', async () => {
    const lookup = 'GET /router/translate-path?path=%2Fa'
    const at = (status: number, ...articles: object[]) => finished({ [ARTICLES]: articles, [ROUTES]: { [lookup]: answer(status) } }, {}, { 'reads.json.gz': [{ request: '/router/translate-path?path=/a', ...answer(status) }] })
    const change = { request: lookup, from: 404, to: 200 }
    const updated = await found(at(404, article(1)), at(200, article(1, { title: 'Later' })))
    expect([updated.shape.statuses.routes, updated.content!.routes.statuses]).toEqual([[change], []])
    for (const articles of [[article(1), article(2)], [], [article(1, { status: false })], [article(1, { path: { alias: '/a' } })]]) {
      const { shape, content } = await found(at(404, article(1)), at(200, ...articles))
      expect([shape.statuses.routes, content!.routes.statuses]).toEqual([[], [change]])
      // A line of the requests file is asked for by name, so its status is always shape.
      expect(shape.statuses.requests).toHaveLength(1)
    }
  })

  it.each([['GET /canvas/content-api#unauthorized'], [`GET /canvas/content-api?requestUri=${encodeURIComponent(CANVAS_NOT_FOUND)}`], [`GET /canvas/content-api?requestUri=${CANVAS_BAD_REQUEST}`]])('has %s with another status whatever was published, as it asks for no page of the site', async (fixed) => {
    const page = 'GET /canvas/content-api?requestUri=%2Fa'
    const at = (status: number, ...articles: object[]) => finished({ [ARTICLES]: articles, [ROUTES]: { [fixed]: answer(status), [page]: answer(status) } })
    const { shape, content } = await found(at(401, article(1)), at(403, article(1), article(2)))
    expect(shape.statuses.routes).toEqual([{ request: fixed, from: 401, to: 403 }])
    expect(content!.routes.statuses).toEqual([{ request: page, from: 401, to: 403 }])
  })

  it('has the recorded answers with another status, and a router lookup that began to fail', async () => {
    const lookup = 'GET /en/router/translate-path?path=%2Fa'
    const recorded = (view: number, found: number, request: number) => finished({ [ROUTES]: { 'GET /jsonapi/views/a/b': answer(view), [lookup]: answer(found) } }, {}, { 'reads.json.gz': [{ request: '/jsonapi?a: b', ...answer(request) }, { request: '/x', as: 'ann', ...answer(200) }] })
    const [from, to] = [recorded(200, 200, 200), recorded(404, 500, 403)]
    const { shape } = await found(from, to)
    expect(shape.statuses).toEqual({ routes: [{ request: lookup, from: 200, to: 500 }, { request: 'GET /jsonapi/views/a/b', from: 200, to: 404 }], requests: [{ request: 'GET /jsonapi?a: b', from: 200, to: 403 }], writes: [] })
    expect(parts((await runOn('diff', from, to)).text).shape).toBe(`### Recorded routes\n\n- \`${lookup}\`: 200 to 500\n- \`GET /jsonapi/views/a/b\`: 200 to 404\n\n### Recorded requests\n\n- \`GET /jsonapi?a: b\`: 200 to 403`)
  })

  it('lists everything, however much there is', async () => {
    const many = Array.from({ length: 30 }, (_, at) => `type_${at}--type_${at}`)
    const { text } = await runOn('diff', finished({ 'index/en.json': index() }), finished({ 'index/en.json': index(...many) }), '--shape')
    for (const type of many) expect(text).toContain(`\`${type}\``)
  })
})

describe('snapshots that were not made alike', () => {
  const HASHES = { one: '1'.repeat(64), two: '2'.repeat(64) }
  const made = (block: Files = {}, files: Files = {}) => finished(files, { snapshot: { access: 'visitor', sanitize: { sanitized: true, policy: HASHES.one }, files: 'bundle', limits: {}, ...block } })
  const first = (text: string) => text.slice(0, text.indexOf('## Shape')).trim().split('\n')
  const HEAD = 'These two were not made alike, so what follows can come from that and not from the site:'

  it('says so before anything else, --shape or not', async () => {
    const [from, to] = [made(), made({ access: 'administrator', sanitize: { sanitized: false, policy: HASHES.two }, files: 'none', limits: { files: { maxFileBytes: 5 } } })]
    const lines = [
      HEAD, '',
      '- Access level: visitor to administrator. An administrator reads types, fields and unpublished content that a visitor does not.',
      '- Sanitization policy: sanitized (`111111111111`) to not sanitized. Fields that were replaced show as changed, and what was left out shows as added or removed.',
      '- Limits: none to `{"files":{"maxFileBytes":5}}`',
      '- Public files: bundle to none',
    ]
    for (const flags of [[], ['--shape']]) expect(first((await runOn('diff', from, to, ...flags)).text)).toEqual(lines)
    const { unlike, shape } = await found(from, to, '--shape')
    expect(unlike).toEqual([
      { what: 'access', from: 'visitor', to: 'administrator' },
      { what: 'policy', from: { sanitized: true, policy: HASHES.one }, to: { sanitized: false, policy: HASHES.two } },
      { what: 'limits', from: {}, to: { files: { maxFileBytes: 5 } } },
      { what: 'files', from: 'bundle', to: 'none' },
    ])
    // It is about how they were made, so it is no change of the site.
    expect(shape.changed).toBe(false)
  })

  it('says it of two sanitized with other rules, and not of two made alike', async () => {
    expect(first((await runOn('diff', made(), made({ sanitize: { sanitized: true, policy: HASHES.two } }))).text)[2]).toBe('- Sanitization policy: sanitized (`111111111111`) to sanitized (`222222222222`). Fields that were replaced show as changed, and what was left out shows as added or removed.')
    expect((await runOn('diff', made(), made())).text).toMatch(/^## Shape/)
    expect((await found(made(), made())).unlike).toEqual([])
  })

  it('says it when one alone says how it was made, as a preset does not', async () => {
    expect(first((await runOn('diff', made(), finished())).text)).toEqual([HEAD, '', '- The new one does not say how it was made, as a preset does not.'])
    expect(first((await runOn('diff', finished(), made())).text)).toEqual([HEAD, '', '- The old one does not say how it was made, as a preset does not.'])
    expect((await found(finished(), made())).unlike).toEqual([{ what: 'unknown', from: null, to: 'recorded' }])
  })

  it.each([[0], [1]])('counts the resources of a type that is limited, given at %i, and names none', async (at) => {
    const files = [{ [ARTICLES]: [article(1), article(2)] }, { [ARTICLES]: [article(2, { title: 'Later' }), article(3)] }]
    const [from, to] = files.map((entry, side) => made(side === at ? { limits: { 'node--article': { newest: 2 } } } : {}, entry)) as [string, string]
    const { limited, shape, content } = await found(from, to)
    expect({ limited, changed: shape.changed }).toEqual({ limited: ['node--article'], changed: false })
    expect(content!.resources).toEqual([{ type: 'node--article', language: 'en', from: 2, to: 2, added: { count: 1 }, removed: { count: 1 }, changed: { count: 1, labels: ['2 (Later), was 2 (Article 2)'] }, fields: { title: 1 } }])
    const { text } = await runOn('diff', from, to)
    expect(first(text)).toContain('Limited to some of their resources, so the ones that came or went are counted and not named: `node--article`.')
    expect(parts(text).content).toContain('- `node--article`, en: changed 2 (Later), was 2 (Article 2)')
    expect(text).not.toMatch(/Article [13]/)
  })

  it('says which types are limited in both by the same rule', async () => {
    const limits = { limits: { 'node--article': { newest: 2 } } }
    expect((await found(made(limits), made(limits))).unlike).toEqual([])
    expect(first((await runOn('diff', made(limits), made(limits))).text)).toEqual(['Limited to some of their resources, so the ones that came or went are counted and not named: `node--article`.'])
  })

  it('does not take how many resources a limited type has for a limit', async () => {
    const limited = (kept: number, more: Files = {}) => made({ limits: { 'node--article': { newest: 5, kept, of: kept + 9, ...more } } })
    expect((await found(limited(4), limited(5))).unlike).toEqual([])
    expect((await found(limited(5), limited(5, { order: 'first' }))).unlike).toEqual([{ what: 'limits', from: { 'node--article': { newest: 5 } }, to: { 'node--article': { newest: 5, order: 'first' } } }])
  })
})

describe('what the manifest says of the site\'s answers', () => {
  const cache = (lifetime: string, vary: string, expires?: string) => ({ cache: { public: { 'cache-control': lifetime, vary, ...(expires ? { expires } : {}) }, private: { 'cache-control': 'no-cache, private' } } })
  const detection = (...methods: string[]) => ({ negotiation: { interface: methods } })

  it('has the old and new cache headers, and takes `vary` in any order', async () => {
    const [from, to] = [finished({}, cache('max-age=300, public', 'Cookie, X-Consumer-ID', 'Sun, 19 Nov 1978 05:00:00 GMT')), finished({}, cache('max-age=60, public', 'x-consumer-id,Cookie'))]
    expect((await found(from, to)).shape).toMatchObject({ changed: true, cache: [
      { answers: 'public', header: 'cache-control', from: 'max-age=300, public', to: 'max-age=60, public' },
      { answers: 'public', header: 'expires', from: 'Sun, 19 Nov 1978 05:00:00 GMT', to: null },
    ] })
    expect(parts((await runOn('diff', from, to)).text).shape).toBe('### Cache headers\n\n- `cache-control` of answers a cache may keep: `max-age=300, public` to `max-age=60, public`\n- `expires` of answers a cache may keep: `Sun, 19 Nov 1978 05:00:00 GMT` to none')
    expect((await runOn('diff', from, finished({}, { cache: { ...cache('max-age=300, public', 'Cookie, X-Consumer-ID', 'Sun, 19 Nov 1978 05:00:00 GMT').cache, private: { vary: 'Cookie' } } }))).text).toContain('- `vary` of answers no cache may keep: none to `Cookie`')
  })

  it('has the order the site detects its language in, and the language it falls back to', async () => {
    const [from, to] = [finished({}, detection('language-user', 'language-url')), finished({}, { negotiation: { interface: ['language-url', 'language-selected'], selected: 'es' } })]
    expect((await found(from, to)).shape).toMatchObject({ changed: true, languageDetection: { from: { interface: ['language-user', 'language-url'] }, to: { interface: ['language-url', 'language-selected'], selected: 'es' } } })
    expect(parts((await runOn('diff', from, to)).text).shape).toBe('### Language detection\n\n- language-user, language-url to language-url, language-selected (es)')
    expect(parts((await runOn('diff', from, finished({}, detection()))).text).shape).toBe('### Language detection\n\n- language-user, language-url to none')
    expect((await found(from, from)).shape.changed).toBe(false)
  })

  it('does not compare either with a snapshot that has no record of it', async () => {
    const { shape, notCompared } = await found(finished(), finished({}, { ...cache('max-age=60, public', ''), ...detection('language-url') }))
    expect({ changed: shape.changed, notCompared }).toEqual({ changed: false, notCompared: ['the cache headers', 'the order the site detects its language in'] })
  })
})

describe('what only one snapshot has a record of', () => {
  it('is said and is no change', async () => {
    const [from, to] = [finished(), finished({ 'filters.json.gz': { 'node--article': {}, hiddenFields: {} } })]
    const { shape, notCompared } = await found(from, to)
    expect(shape.changed).toBe(false)
    expect(notCompared).toEqual(['filter paths', 'filters on fields that a reader cannot see'])
    expect((await runOn('diff', from, to)).text).toMatch(/^Not compared, as only one of the two has a record of it: filter paths, filters on fields that a reader cannot see\.\n\n## Shape/)
  })

  it('has the types that only one has filters of, and not a type that is new or gone', async () => {
    const mail = { visitor: { mail: { state: 'refused' } } }
    const filters = (types: string[], paths: string[], hidden: string[]) => finished({ 'index/en.json': index(...types), 'filters.json.gz': { ...Object.fromEntries(paths.map((type) => [type, {}])), hiddenFields: Object.fromEntries(hidden.map((type) => [type, mail])) } })
    const from = filters(['node--article', 'node--page', 'user--user', 'node--gone'], ['node--article', 'node--page', 'node--gone'], ['node--article', 'user--user', 'node--gone'])
    const to = filters(['node--article', 'node--page', 'user--user', 'node--new'], ['node--article', 'user--user', 'node--new'], ['node--article', 'node--page', 'node--new'])
    const { shape, notCompared } = await found(from, to)
    expect(shape.filters).toEqual({ types: [], hiddenFields: [] })
    expect(notCompared).toEqual(['filter paths of node--page', 'filter paths of user--user', 'filters on fields of node--page that a reader cannot see', 'filters on fields of user--user that a reader cannot see'])
  })

  it('has the recorded requests that are not next to the snapshot, where all of them would read as removed', async () => {
    const reads = { 'reads.json.gz': [{ request: '/x', ...answer(200) }], 'writes.json.gz': [] }
    const [from, to] = [finished({}, {}, reads), finished({}, {}, reads, 'below/elsewhere')]
    const { content, notCompared } = await found(from, to)
    expect(notCompared).toEqual(['recorded requests', 'write scripts'])
    expect(content!.requests).toMatchObject({ removed: [] })
  })

  it('does not have the profile of a site that no visitor can read', async () => {
    const { shape, notCompared } = await found(finished({}, { drupal: { core: '11.5.1', profile: 'unknown', modules: {} } }), finished())
    expect({ changed: shape.changed, notCompared }).toEqual({ changed: false, notCompared: ['the install profile'] })
  })
})

describe('a change of the content', () => {
  it('has the entities by their labels and the fields that differ, and leaves out what another install makes', async () => {
    const other = (nid: number, title: string) => ({ ...article(nid, { title, created: '2026-02-02' }), id: `11111111-1111-4111-8111-11111111111${nid}` })
    const from = finished({ [ARTICLES]: [article(1, { created: '2026-01-01' }), article(2)] })
    expect((await found(from, finished({ [ARTICLES]: [other(1, 'Article 1')] }))).content!.resources).toEqual([
      { type: 'node--article', language: 'en', from: 2, to: 1, added: { count: 0, labels: [] }, removed: { count: 1, labels: ['2 (Article 2)'] }, changed: { count: 0, labels: [] }, fields: {} },
    ])
    expect((await found(from, finished({ [ARTICLES]: [other(1, 'Another\n  title'), article(2)] }))).content!.resources[0]).toMatchObject({ changed: { count: 1, labels: ['1 (Another title), was 1 (Article 1)'] }, fields: { title: 1 } })
  })

  it('has an entity whose internal id only one snapshot was given as the same, by its UUID', async () => {
    const { drupal_internal__nid: _nid, ...attributes } = article(1).attributes
    const [from, to] = [finished({ [ARTICLES]: [{ ...article(1), attributes }, article(2)] }), finished({ [ARTICLES]: [article(1), article(2)] })]
    expect((await found(from, to)).content!.resources).toMatchObject([{ added: { count: 0 }, removed: { count: 0 }, changed: { count: 1 }, fields: { drupal_internal__nid: 1 } }])
  })

  it('goes by the UUID for entities whose internal ids were all replaced by one value', async () => {
    const redacted = (...nids: number[]) => finished({ [ARTICLES]: nids.map((nid) => article(nid, { drupal_internal__nid: 0 })) })
    expect((await found(redacted(1, 2), redacted(1, 2))).content!.resources).toEqual([])
    // The value is no name either when it is on one resource of a side and on several of the other.
    for (const [from, to, gone, come] of [[[1, 2], [1], ['0 (Article 2)'], []], [[2], [1, 2], [], ['0 (Article 1)']]] as const) {
      expect((await found(redacted(...from), redacted(...to))).content!.resources).toMatchObject([{ removed: { labels: gone }, added: { labels: come }, changed: { count: 0 } }])
    }
  })

  it('does not have an answer that differs in when an account was last there', async () => {
    const [from, to] = ['2026-01-01', '2026-01-02'].map((access) => finished({ [ROUTES]: { 'GET /a': answer(200, { data: [{ type: 'user--user', id: 'u', attributes: { name: 'a', access } }], access: null }) } }))
    expect((await found(from!, to!)).content!.routes.bodies).toEqual([])
  })

  it('has the answers with another body, with themed pages set aside', async () => {
    const recorded = (css: string, body: unknown) => finished({ [ROUTES]: { 'GET /a': answer(200, body), 'GET /b': answer(404, `<html>${css}`) } }, {}, { 'reads.json.gz': [{ request: '/c', ...answer(200, body) }] })
    const { content } = await found(recorded('one', { a: 1 }), recorded('two', { a: 2 }))
    expect(content!.routes).toEqual({ total: 2, added: [], removed: [], statuses: [], bodies: ['GET /a'] })
    expect(content!.requests).toEqual({ total: 1, added: [], removed: [], statuses: [], bodies: ['GET /c'] })
  })
})
