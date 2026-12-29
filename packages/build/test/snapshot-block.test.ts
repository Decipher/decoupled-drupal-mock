/** The `snapshot` block of a manifest: how the snapshot was made, and nothing of the site it was made from. */

import { afterEach, describe, expect, it } from 'vitest'
import { main } from '../src/cli'
import { DEFAULTS } from '../src/sanitize/defaults'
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
        sanitized: true, profile: 'default', policy: HASH, unpublished: 'kept', users: 'referenced',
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
    expect(written).not.toContain(new URL(`http://${run.seen[0]!.headers.host}`).port)
    expect(JSON.stringify(run.manifest())).not.toContain(token)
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
