/** The `snapshot` block of a manifest: how the snapshot was made, and nothing of the site it was made from. */

import { afterEach, describe, expect, it } from 'vitest'
import { createDrupal } from 'decoupled-drupal-mock'
import type { Dump, Manifest } from 'decoupled-drupal-mock'
import { main } from '../src/cli'
import { namesOnlyInDebug } from '../src/record/omissions'
import { DEFAULTS } from '../src/sanitize/defaults'
import { FIELD_RULES } from '../src/sanitize/field-rules'
import { createPolicy } from '../src/sanitize/policy'
import type { SanitizeRules } from '../src/sanitize/policy'
import { policyHash } from '../src/sanitize/policy-hash'
import { planted, requests, routes } from './planted-site'
import { OFF, recordSiteOf, resource, row } from './sanitize-site'
import type { Site } from './sanitize-site'
import { closeServers } from './serve'

afterEach(closeServers)

const none = { visitor: 'none' as const }
const site: Site = {
  types: {
    'node--page': [row('node--page', 'a', { drupal_internal__nid: 1, status: true })],
    'user--user': [],
    'acme_ledger--entry': [{ ...row('acme_ledger--entry', '1'), ...none }],
    'key--key': [row('key--key', 'k')],
    'consumer--consumer': [row('consumer--consumer', 'app')],
  },
}
const HASH = expect.stringMatching(/^[0-9a-f]{64}$/) as string
const blockOf = ({ manifest }: Awaited<ReturnType<typeof recordSiteOf>>) => (manifest() as unknown as { snapshot: Record<string, unknown> & { sanitize: Record<string, unknown> } }).snapshot

describe('the snapshot block', () => {
  it('says how a sanitized administrator snapshot was made', async () => {
    const run = await recordSiteOf(site, { skipTypes: ['key--*'] })
    expect(run.code, run.out.join('\n')).toBe(0)
    expect(run.manifest().format).toBe(1)
    expect(blockOf(run)).toMatchObject({
      tool: { name: 'decoupled-drupal-mock-build', version: expect.stringMatching(/^\d+\.\d+\.\d+/) as string },
      access: 'administrator',
      readOnly: true,
      sanitize: {
        sanitized: true, profile: 'default', policy: HASH, unpublished: 'roles', unpublishedWithNodeAccess: 'drop', users: 'referenced',
        types: { 'acme_ledger--entry': 'drop', 'consumer--consumer': 'drop', 'key--key': 'drop', 'node--page': 'permitted', 'user--user': 'keep' },
      },
      files: 'bundle',
      limits: {},
    })
    expect(blockOf(run).sanitize).not.toHaveProperty('anonymise')
  })

  it('says how one that is not sanitized was made, by a visitor', async () => {
    const block = blockOf(await recordSiteOf(site, { sanitize: OFF, skipTypes: ['key--*'] }, { visitor: true }))
    expect(block).toMatchObject({ access: 'visitor', readOnly: true })
    expect(block.sanitize).toEqual({
      sanitized: false, profile: 'off', policy: HASH, unpublished: 'kept', users: 'all',
      types: { 'acme_ledger--entry': 'keep', 'consumer--consumer': 'drop', 'key--key': 'drop', 'node--page': 'keep', 'user--user': 'keep' },
    })
  })

  it('says which accounts are kept, and when they have their real names', async () => {
    expect(blockOf(await recordSiteOf(site, { sanitize: { users: { keep: 'none', anonymise: false } } })).sanitize).toMatchObject({ users: 'none', anonymise: false })
  })

  it.each([{}, { sanitize: OFF }])('holds no host, no credential and no value of the site, with %j', async (config) => {
    const token = 'a-token-to-keep-secret'
    const run = await recordSiteOf(planted, { routes, access: { level: 'administrator', token }, ...config }, { requests })
    expect(run.code, run.out.join('\n')).toBe(0)
    const written = JSON.stringify(blockOf(run))
    expect(written).not.toMatch(/planted|kept\.|127\.0\.0\.1|localhost|https?:|site\.test|drupal\.invalid/i)
    expect(written).not.toContain(token)
    // The digits alone can be in the hash of the rules by chance.
    expect(written).not.toContain(`:${new URL(`http://${run.seen[0]!.headers.host}`).port}`)
    expect(JSON.stringify(run.manifest())).not.toContain(token)
  })
})

describe('what a read without drush lacks', () => {
  const FIXED = '11.5.1'
  const named = (path: string) => ({ meta: { omitted: { detail: 'Some.', links: { help: { href: 'https://www.drupal.org/docs' }, 'item--1': { href: path, meta: { rel: 'item' } } } } } })
  const PAGE = '/jsonapi/node/page?page%5Blimit%5D=50'
  const omitting = { [PAGE]: { body: { data: [site.types['node--page']![0]!.resource], ...named('/jsonapi/node/page/draft') } } }
  const learned = async (more: Site['more'], drupal: Partial<Manifest['drupal']> = {}, options: Parameters<typeof recordSiteOf>[2] = { visitor: true }) => {
    const run = await recordSiteOf({ ...site, more: more ?? {} }, { drupal: { core: FIXED, profile: 'minimal', modules: {}, ...drupal } }, options)
    expect(run.code, run.out.join('\n')).toBe(0)
    return { drupal: run.manifest().drupal, lacks: blockOf(run).lacks, report: run.report()?.json.lacks.join('\n') }
  }
  const NO_NAMES = 'The names of what JSON:API omits.'

  it.each([['a visitor', { visitor: true }], ['an administrator', {}], ['a visitor who keeps everything', { visitor: true, unsanitized: true }]])('is all of it for %s, where no answer names what it omits', async (_, options) => {
    const { drupal, lacks, report } = await learned({}, {}, options)
    expect(lacks).toEqual(['jsonapiDebug', 'phantomConfig', 'languageDetection'])
    expect(drupal).not.toHaveProperty('jsonapiDebug')
    if (report !== undefined) expect(report).toContain(NO_NAMES)
  })

  it.each([['a visitor', { visitor: true }], ['an administrator', {}]])('is not `jsonapi.debug` where an answer to %s names one', async (_, options) => {
    const { drupal, lacks, report } = await learned(omitting, {}, options)
    expect(lacks).toEqual(['phantomConfig', 'languageDetection'])
    expect(drupal).toEqual({ core: FIXED, profile: 'minimal', modules: {}, jsonapiDebug: true })
    expect(report).not.toContain(NO_NAMES)
  })

  it('is told by a recorded request too', async () => {
    const { drupal } = await learned({ '/jsonapi/list': { body: { data: [], ...named('/jsonapi/node/page/draft') } } }, {}, { visitor: true, requests: ['/jsonapi/list'] })
    expect(drupal.jsonapiDebug).toBe(true)
  })

  it('is not told by an answer that says it omits some and names none', async () => {
    const { lacks } = await learned({ [PAGE]: { body: { data: [], meta: { omitted: { links: { help: { href: 'x' } } } } } } })
    expect(lacks).toContain('jsonapiDebug')
  })

  it('is not told by a release that names them whatever its parameters are', async () => {
    const { drupal, lacks } = await learned(omitting, { core: '11.5.0' })
    expect(drupal).not.toHaveProperty('jsonapiDebug')
    expect(lacks).toEqual(['phantomConfig', 'languageDetection'])
  })

  it('is not lacking where the config says it', async () => {
    const { drupal, lacks } = await learned({}, { jsonapiDebug: true })
    expect(drupal.jsonapiDebug).toBe(true)
    expect(lacks).toEqual(['phantomConfig', 'languageDetection'])
  })

  it.each(['10.5.9', '10.6.23', '10.6.24', '10.7.0', '11.3.12', '11.4.14', '11.4.15', '11.5.0', '11.5.1', '11.5.1-dev', '11.6.0', '12.0.0', '12.0.1', '12.1.0', '13.0.0', '9.5.11', '11', 'x'])('is asked of the releases that the mock takes to be quiet: %s', (core) => {
    const dump = {
      manifest: { preset: 'p', drupal: { core, profile: 'x', modules: {} }, built: '', origin: 'https://drupal.test', languages: { en: '' }, defaultLanguage: 'en', files: {} },
      index: { en: { links: { 'node--page': { href: 'https://drupal.test/jsonapi/node/page' } } } },
      resources: { en: { 'node--page': [{ type: 'node--page', id: 'a', attributes: {} }, { type: 'node--page', id: 'b' }] } },
      recorded: {},
      access: { en: { 'node--page': { omitted: ['b'], phantom: ['b'] } } },
    } as unknown as Dump
    const { body } = createDrupal(dump, { baseUrl: 'https://drupal.test' }).handle('GET', '/jsonapi/node/page')
    expect((body as { data: unknown[] }).data).toHaveLength(1)
    expect(namesOnlyInDebug(core)).toBe(!(body as { meta?: unknown }).meta)
  })
})

describe('the hash of a policy', () => {
  const hashOf = (rules: SanitizeRules) => policyHash(createPolicy(rules, DEFAULTS))
  const rules: SanitizeRules = { types: { 'node--a': 'keep', 'node--b': 'drop' }, fields: { 'node--a.x': 'keep', 'node--a.y': 'null' }, users: { keep: 'all', named: [3, 1] } }

  it('does not change with the order of the keys, or from one run to the next', () => {
    const turned: SanitizeRules = { users: { named: [1, 3], keep: 'all' }, fields: { 'node--a.y': 'null', 'node--a.x': 'keep' }, types: { 'node--b': 'drop', 'node--a': 'keep' } }
    expect(hashOf(turned)).toBe(hashOf(rules))
    expect(hashOf({})).toBe(hashOf({ users: { keep: 'referenced', anonymise: true } }))
  })

  it.each<[string, SanitizeRules]>([
    ['a type', { ...rules, types: { 'node--a': 'keep' } }], ['an action', { ...rules, types: { 'node--a': 'seen', 'node--b': 'drop' } }],
    ['a field', { ...rules, fields: {} }], ['an account', { ...rules, users: { keep: 'all', named: [3] } }], ['the anonymising', { ...rules, users: { ...rules.users, anonymise: false } }],
  ])('changes with %s', (_, other) => { expect(hashOf(other)).not.toBe(hashOf(rules)) })

  it('changes with the built-in table, and not with the notes beside its rows', () => {
    const [first, ...rest] = DEFAULTS
    const given = policyHash(createPolicy({}, DEFAULTS))
    expect(policyHash(createPolicy({}, rest))).not.toBe(given)
    expect(policyHash(createPolicy({}, [{ ...first!, basis: 'Another note' }, ...rest]))).toBe(given)
  })

  it('changes with each of the built-in rules for fields', () => {
    const given = policyHash(createPolicy({}, DEFAULTS))
    const [byKind, byName, byStorage, ofAccount] = FIELD_RULES as [unknown, unknown[], unknown, unknown]
    const hashes = [[[], byName, byStorage, ofAccount], [byKind, [...byName].reverse(), byStorage, ofAccount], [byKind, byName, [], ofAccount], [byKind, byName, byStorage, 'null']].map((tables) => policyHash(createPolicy({}, DEFAULTS), tables))
    expect(new Set([given, ...hashes]).size).toBe(5)
    expect(policyHash(createPolicy({}, DEFAULTS), FIELD_RULES)).toBe(given)
    // A pattern has no JSON of its own, and would be the same for any.
    expect(JSON.stringify(FIELD_RULES)).toContain('ip_address|remote_addr')
  })

  it('is another one where nothing is sanitized', () => {
    expect(policyHash(undefined)).toMatch(/^[0-9a-f]{64}$/)
    expect(policyHash(undefined)).not.toBe(hashOf({}))
  })
})

describe('a snapshot that is sanitized', () => {
  const PROFILE = 'sanitized with the default profile'

  it('is said to be so with the name of the profile, wherever it is said', async () => {
    const run = await recordSiteOf(site)
    expect(run.out[0]).toContain(PROFILE)
    expect(run.report()!.markdown).toContain(PROFILE)
    expect(run.report()!.json.profile).toBe('default')
    expect((await recordSiteOf(site, {}, { flags: ['--plan'] })).out).toContain('The snapshot would be sanitized with the default profile.')
    const checked: string[] = []
    const never = (): never => { throw new Error('called') }
    await main(['check', `${run.folder}/dump`], {}, { stdout: (line) => checked.push(line), stderr: (line) => checked.push(line), drush: never, crawl: never })
    expect(checked[0]).toBe('This snapshot was sanitized with the default profile.')
  })

  it('is not said of one that is not', async () => {
    const run = await recordSiteOf({ types: { 'node--page': [{ resource: resource('node--page', 'a') }] } }, { sanitize: OFF })
    expect(run.everything()).not.toContain('sanitized with')
  })
})
