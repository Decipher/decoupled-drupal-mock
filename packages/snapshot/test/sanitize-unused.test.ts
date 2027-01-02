import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULTS } from '../src/sanitize/defaults'
import { createPolicy } from '../src/sanitize/policy'
import type { SanitizeRules } from '../src/sanitize/policy'
import { unusedRules } from '../src/sanitize/unused'
import { closeServers } from './serve'
import { recordSiteOf, resource, row } from './sanitize-site'
import type { Site } from './sanitize-site'

afterEach(closeServers)

const office = resource('node--office', '1', { field_email: 'x', field_place: [{ locality: 'x' }] }, { field_owner: { data: null } })
const unused = (rules: SanitizeRules): string[] => unusedRules(createPolicy(rules, DEFAULTS), ['node--office', 'node--empty'], [office])

describe('a rule', () => {
  it.each(['node--office', 'node--*', 'node--empty'])('for the type %s is used', (type) => { expect(unused({ types: { [type]: 'keep' } })).toEqual([]) })

  it.each(['node--bureau', 'media--*'])('for the type %s matched nothing', (type) => { expect(unused({ types: { [type]: 'keep' } })).toEqual([`sanitize.types.${type}`]) })

  it.each(['node--office.field_email', '*.field_owner', 'node--office.field_place.locality', 'node--*.field_*.loc*', 'node--empty.field_x'])('for the field %s is used', (field) => {
    expect(unused({ fields: { [field]: 'keep' } })).toEqual([])
  })

  it.each(['node--bureau.field_email', 'node--office.field_mail', 'node--office.field_place.town', 'node--office.field_email.value'])('for the field %s matched nothing', (field) => {
    expect(unused({ fields: { [field]: 'keep' } })).toEqual([`sanitize.fields.${field}`])
  })
})

describe('a rule for a type that is never read', () => {
  it.each(['consumer--consumer', 'oauth2_token--*', 'oauth2_token--bearer', 'consumer--*'])('stops the command when it keeps %s', async (type) => {
    const { code, out, seen } = await recordSiteOf({ types: {} }, { sanitize: { types: { [type]: 'keep' }, fields: { [`${type}.secret`]: 'keep' } } })
    expect(code).toBe(1)
    const reason = 'is for a type that is never read, as it holds secrets or differs on each install. No rule turns it on.'
    expect(out).toEqual(expect.arrayContaining([`\`sanitize.types.${type}\` ${reason}\n\`sanitize.fields.${type}.secret\` ${reason}`.split('\n')].flat()))
    expect(seen).toEqual([])
  })

  it.each([{ 'consumer--consumer': 'drop' }, { '*': 'keep' }, { 'con*': 'seen' }] as const)('is taken when it asks for none by name: %j', (types) => {
    expect(createPolicy({ types }, DEFAULTS).types).toHaveLength(1)
  })
})

describe('a recording with a misspelt rule', () => {
  const by = { uid: { data: { type: 'user--user', id: 'sam', meta: { drupal_internal__target_id: 7 } } } }
  const site = (title: string): Site => ({ types: { 'node--page': [row('node--page', 'a', { title }, by)], 'user--user': [row('user--user', 'sam', { drupal_internal__uid: 7, name: 'Sam Planted' })] } })
  const misspelt = { sanitize: { fields: { 'node--pages.title': 'keep' } } }

  it('says so and goes on', async () => {
    const { code, out } = await recordSiteOf(site('A page'), misspelt)
    expect(code).toBe(0)
    expect(out).toContain('`sanitize.fields.node--pages.title` matched nothing on the site. Check how it is spelt.')
  })

  it('writes nothing and exits 3 with `--strict`', async () => {
    const { code, out, resources } = await recordSiteOf(site('A page'), misspelt, { flags: ['--strict'] })
    expect(code).toBe(3)
    expect(out).toContain('`sanitize.fields.node--pages.title` matched nothing on the site.')
    expect(out).toContain('No snapshot was written, as `--strict` was given.')
    expect(resources('node--page')).toBeUndefined()
  })

  it('does the same with `--strict` for a name the sweep cannot take out, and not for one it can', async () => {
    const { code, out } = await recordSiteOf(site('sam-planted and sam-planted'), {}, { flags: ['--strict'], unsanitized: false })
    expect(code).toBe(3)
    expect(out).toContain('4 replaced values are left inside a longer word.')
    expect(await recordSiteOf(site('By Sam Planted'), {}, { flags: ['--strict'] })).toMatchObject({ code: 0 })
    expect(await recordSiteOf(site('sam-planted'), {}, { flags: ['--strict'], unsanitized: true })).toMatchObject({ code: 0 })
  })
})
