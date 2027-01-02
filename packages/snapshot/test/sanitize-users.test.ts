/** Which accounts a sanitized recording has and how they are read, against a small Drupal with a few of them. */

import { afterEach, describe, expect, it } from 'vitest'
import type { Resource } from 'decoupled-drupal-mock'
import { mentionedAccounts, unusedFiles } from '../src/sanitize/accounts'
import { closeServers } from './serve'
import { recordSiteOf, resource, row } from './sanitize-site'
import type { Row, Site } from './sanitize-site'

afterEach(closeServers)

const by = (id: string, uid?: number) => ({ data: { type: 'user--user', id, ...(uid === undefined ? {} : { meta: { drupal_internal__target_id: uid } }) } })
const file = (id: string) => row('file--file', id, { uri: { url: `/sites/default/files/${id}.png` } })
const picture = (id: string) => ({ user_picture: { data: { type: 'file--file', id } } })
/** An account. A visitor gets its display name, or nothing of one that is private. */
const account = (id: string, uid: number, relationships: Record<string, unknown> = {}, seen = true): Row => ({
  resource: resource('user--user', id, { drupal_internal__uid: uid, name: `planted ${id}`, display_name: `planted ${id}`, mail: `${id}@planted.test`, preferred_langcode: 'en', path: { alias: `/users/${id}` } }, relationships),
  visitor: seen ? resource('user--user', id, { display_name: `planted ${id}` }) : 'none',
})
const none = (given: Row): Row => ({ ...given, visitor: 'none' })

const site: Site = {
  types: {
    // First in the index, and read last all the same.
    'user--user': [account('bo', 3, { friend: by('cy', 4) }), account('ann', 2, picture('face')), account('cy', 4), account('di', 5, picture('shared'), false), account('eve', 6)],
    'node--page': [
      row('node--page', 'a', { status: true }, { uid: by('di', 5), revision_uid: by('bo', 3), field_image: { data: { type: 'file--file', id: 'shared' } } }),
      row('node--page', 'b', { status: true }, { uid: by('ann'), field_people: { data: [by('gone', 9).data, { type: 'user--user', id: 'missing' }] } }),
      none(row('node--page', 'hidden', { status: true }, { uid: by('eve', 6) })),
    ],
    'file--file': [file('face'), file('shared')],
  },
  more: {
    ...Object.fromEntries(['face', 'shared'].map((id) => [`/sites/default/files/${id}.png`, { body: 'image' }])),
    '/jsonapi/list': { body: { data: [resource('node--page', 'c', {}, { uid: by('cy', 4) })], included: [resource('user--user', 'cy', { display_name: 'planted cy' }), resource('user--user', 'bo', { display_name: 'planted bo' })] } },
  },
}
const ids = (list: Resource[] | undefined) => list?.map(({ id }) => id)
const record = (users: Record<string, unknown> = {}, ...rest: Parameters<typeof recordSiteOf> extends [unknown, unknown?, ...infer Rest] ? Rest : never) => recordSiteOf(site, { sanitize: { users, files: { hashNames: false } } }, ...rest)

describe('the accounts of a snapshot', () => {
  it('are the ones a kept resource refers to, with names made from their ids', async () => {
    const { code, out, resources, everything } = await record()
    expect(code, out.join('\n')).toBe(0)
    for (const langcode of ['en', 'es']) expect(ids(resources('user--user', langcode))).toEqual(['ann', 'bo', 'di'])
    expect(resources('user--user')!.map(({ attributes }) => attributes)).toMatchObject([{ name: 'user-2', mail: 'user-2@example.com', path: { alias: null } }, { name: 'user-3' }, { name: 'user-5' }])
    expect(everything()).not.toContain('planted')
    expect(out).toContain('Accounts kept: 4, which kept resources refer to or the config names')
    expect(out).toContain('  user--user: 1 of 4 accounts answered 404, left out')
  })

  it('are read by id after every other type and before the routes, and the rest are not asked for', async () => {
    const { lines } = await record()
    const asked = lines()
    const accounts = asked.flatMap((line, index) => /\/jsonapi\/user\/user\//.test(line) ? [index] : [])
    expect(new Set(accounts.map((index) => asked[index]))).toEqual(new Set(['', '/es'].flatMap((lang) => ['ann', 'bo', 'di', 'gone'].map((id) => `GET ${lang}/jsonapi/user/user/${id}`))))
    // The build and a visitor ask for each once, and nobody again to learn why a visitor is refused.
    expect(accounts).toHaveLength(2 * (4 + 3))
    expect(accounts[0]).toBeGreaterThan(asked.findLastIndex((line) => /\/jsonapi\/(node\/page|file\/file)\?page%5Blimit/.test(line)))
    expect(accounts.at(-1)).toBeLessThan(asked.findIndex((line) => line.includes('translate-path')))
    expect(asked.join('\n')).not.toContain('users%2F')
  })

  it('are recorded with what a visitor reads of each', async () => {
    const { access } = await record()
    expect(access()['user--user']).toMatchObject({ visible: ['ann', 'bo'], hidden: expect.arrayContaining(['mail', 'name']), refusals: { 'The current user is not allowed to GET the selected resource. It is hidden.': [] } })
    expect(access()['user--user']).not.toHaveProperty('omitted')
  })

  it('are recorded as omitted where the site says that it omits some', async () => {
    const page = { body: { data: [], meta: { omitted: { links: { help: { href: 'x' }, 'item--1': { href: '/jsonapi/user/user/di' } } } } } }
    const { access } = await recordSiteOf({ ...site, more: { ...site.more, '/es/jsonapi/user/user?page%5Blimit%5D=50': page } })
    expect(access('es')['user--user']!.omitted).toEqual(['di'])
  })

  it.each([[403], [500]])('are closed to visitors where their list answers %i', async (status) => {
    const { access, out } = await recordSiteOf({ ...site, more: { ...site.more, '/es/jsonapi/user/user?page%5Blimit%5D=50': { status, body: {} } } })
    expect(access('es')['user--user']).toEqual({ forbidden: true })
    expect(out.includes('  user--user: 500 in es')).toBe(status === 500)
  })

  it('are gone from an answer that names others, with the references to them', async () => {
    const { recorded } = await recordSiteOf(site, { routes: ['/jsonapi/list'] })
    expect(recorded()['GET /jsonapi/list']!.body).toMatchObject({ data: [{ id: 'c', relationships: { uid: { data: null } } }], included: [{ id: 'bo', attributes: { display_name: 'user-3' } }] })
  })

  it('keep the reference to one that could not be read, and to a deleted one', async () => {
    const { resources } = await record()
    expect(resources('node--page')![1]!.relationships!.field_people!.data).toEqual([by('gone', 9).data, { type: 'user--user', id: 'missing' }])
  })

  it('lose the reference to an account that only another account names', async () => {
    const { resources } = await record()
    expect(resources('user--user')!.find(({ id }) => id === 'bo')!.relationships!.friend).toEqual({ data: null })
  })

  it('have no picture, and it is not fetched unless something else shows it', async () => {
    const { resources, files } = await record()
    expect(resources('user--user')!.map(({ relationships }) => relationships!.user_picture)).toEqual([{ data: null }, undefined, { data: null }])
    expect(files()).toEqual(['shared.png'])
  })
})

describe('the accounts a config asks for', () => {
  it('are kept by their ids, whether something refers to them or not', async () => {
    const { resources, lines, out } = await record({ named: [3, 6, 77] })
    expect(ids(resources('user--user'))).toEqual(['ann', 'bo', 'di', 'eve'])
    // Something refers to the first with its id, so the site is asked for the other two.
    expect(lines().filter((line) => line.includes('internal__uid%5D=') && !line.endsWith('=x'))).toEqual(['GET /jsonapi/user/user?filter%5Bdrupal_internal__uid%5D=6', 'GET /jsonapi/user/user?filter%5Bdrupal_internal__uid%5D=77'])
    expect(out).toContain('The account 77 of `sanitize.users.named` is not there, or this reader may not look it up, so it is not in the snapshot.')
  })

  it('can be those alone, or none', async () => {
    const some = await record({ keep: 'none', named: [6] })
    expect(ids(some.resources('user--user'))).toEqual(['eve'])
    expect(some.resources('node--page')![0]!.relationships).toMatchObject({ uid: { data: null }, revision_uid: { data: null } })
    const { resources, out, lines } = await record({ keep: 'none' })
    expect(resources('user--user')).toBeUndefined()
    expect(out).toContain('Accounts kept: 0, which the config names')
    // Their names are still looked for, and one is not in the list that they are read from.
    expect(lines().filter((line) => /user\/user\/\w/.test(line))).toEqual(['GET /jsonapi/user/user/gone'])
  })

  it('can be all of them, read as a list', async () => {
    const { resources, out, lines } = await record({ keep: 'all' })
    expect(ids(resources('user--user'))).toEqual(['bo', 'ann', 'cy', 'di', 'eve'])
    expect(resources('user--user')![0]!.attributes).toMatchObject({ name: 'user-3' })
    expect(lines()).toContain('GET /jsonapi/user/user?page%5Blimit%5D=50')
    expect(out).toContain('With `sanitize.users.keep` at `all`, the snapshot has every account of the site. By default it has the ones its content refers to.')
  })

  it('can keep their names, pictures and paths, with a warning', async () => {
    const { resources, out, lines, files } = await record({ anonymise: false })
    expect(resources('user--user')![0]).toEqual(site.types['user--user']![1]!.resource)
    expect(files().sort()).toEqual(['face.png', 'shared.png'])
    expect(lines().join()).toContain('path=%2Fusers%2Fann')
    expect(out).toContain('With `sanitize.users.anonymise` off, the snapshot has the real names and addresses of the accounts it keeps. Use it for a site of test accounts alone.')
  })

  it('can be limited to those a visitor reads, or left out as a type', async () => {
    const seen = await recordSiteOf(site, { sanitize: { types: { 'user--user': 'seen' } } })
    expect(ids(seen.resources('user--user'))).toEqual(['ann', 'bo'])
    expect(seen.resources('node--page')![0]!.relationships!.uid).toEqual({ data: null })
    const dropped = await recordSiteOf(site, { sanitize: { types: { 'user--user': 'drop' } } })
    expect(dropped.resources('user--user')).toBeUndefined()
    expect(dropped.lines().join()).not.toContain('user/user')
  })

  it('are left as they are where the config skips their type', async () => {
    const { resources, lines } = await recordSiteOf(site, { skipTypes: ['user--user'] })
    expect(resources('node--page')![0]!.relationships!.uid).toEqual(by('di', 5))
    expect(lines().join()).not.toContain('user/user')
  })
})

describe('accounts of other readings', () => {
  it('are read by a visitor by their ids too', async () => {
    const { resources, out } = await record({ named: [6] }, { visitor: true })
    expect(resources('user--user')!.map(({ id, attributes }) => [id, attributes])).toEqual([['ann', { display_name: 'user-ann' }], ['bo', { display_name: 'user-3' }]])
    expect(out).toContain('  user--user: 1 of 4 accounts answered 403, left out')
    expect(out.join()).toContain('The account 6 of')
  })

  it('are limited in the same way where the site has renamed their type', async () => {
    const member = (id: string, uid: number) => row('member--member', id, { drupal_internal__uid: uid, preferred_langcode: 'en', preferred_admin_langcode: null, name: 'planted' })
    const page = row('node--page', 'a', {}, { uid: { data: { type: 'member--member', id: 'ann' } } })
    const { resources, recorded } = await recordSiteOf({
      types: { 'member--member': [member('ann', 2), member('bo', 3), member('cy', 4)], 'node--page': [page] },
      more: { '/jsonapi/me': { body: { data: resource('node--page', 'b', {}, { uid: { data: { type: 'member--member', id: 'bo' } } }) } } },
    }, { routes: ['/jsonapi/me'], sanitize: { users: { named: [4] } } })
    expect(resources('member--member')!.map(({ attributes }) => attributes!.name)).toEqual(['user-2', 'user-4'])
    expect(recorded()['GET /jsonapi/me']!.body).toMatchObject({ data: { relationships: { uid: { data: null } } } })
  })
})

describe('what refers to accounts and files', () => {
  it('gives each account once, with its internal id when any reference has it', () => {
    const pages = [resource('node--page', 'a', {}, { uid: by('ann', 2) }), resource('node--page', 'b', {}, { uid: by('ann'), other: { data: null } }), { type: 'node--page', id: 'c' }]
    expect(mentionedAccounts(pages, (type) => type === 'user--user')).toEqual(new Map([['ann', '2']]))
  })

  it('leaves the files that nothing names any more', () => {
    expect(unusedFiles(new Set(['x', 'y']), [resource('node--page', 'a', {}, { image: { data: { type: 'file--file', id: 'y' } } })])).toEqual(new Set(['x']))
  })
})
