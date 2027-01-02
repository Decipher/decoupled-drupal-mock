/** The accounts that a snapshot does not have, and that the text of a kept page names all the same. */

import { afterEach, describe, expect, it } from 'vitest'
import { closeServers } from './serve'
import { recordSiteOf, resource, row } from './sanitize-site'
import type { Row, Site } from './sanitize-site'

afterEach(closeServers)

/** Records a site without its drafts. */
const record = (given: Site, sanitize: { users?: object, types?: object } = {}) => recordSiteOf(given, { sanitize: { ...sanitize, types: { 'node--page': 'seen', ...sanitize.types } } })

const by = (id: string, uid: number) => ({ uid: { data: { type: 'user--user', id, meta: { drupal_internal__target_id: uid } } } })
const account = (id: string, uid: number, name: string, display: string, mail: string): Row => ({
  resource: resource('user--user', id, { drupal_internal__uid: uid, name, display_name: display, mail, preferred_langcode: 'en', field_team: 'Night shift 4' }),
  visitor: resource('user--user', id, { display_name: display }),
})
const draft = (id: string, author: ReturnType<typeof by>): Row => ({ ...row('node--page', id, { status: false }, author), visitor: 'none' })

const text = 'Ask Bea Planter (bea_planter_7, bea@planter-mail.io or bea@example.com), says the editor on Night shift 4.'
const site: Site = {
  types: {
    'user--user': [
      account('ann', 2, 'ann_grower', 'Ann Grower', 'ann@planter-mail.io'), account('bea', 7, 'bea_planter_7', 'Bea Planter', 'bea@planter-mail.io'),
      account('cy', 8, 'editor', 'Cy', 'bea@example.com'), account('di', 9, 'di_unread', 'Di Unread', 'di@planter-mail.io'),
    ],
    'node--page': [
      row('node--page', 'open', { status: true, title: 'Thanks to Bea Planter', body: { value: text, format: 'basic_html', processed: `<p>${text}</p>` }, metatag: [{ tag: 'meta', attributes: { name: 'description', content: text } }] }, by('ann', 2)),
      draft('draft', by('bea', 7)), draft('other', by('cy', 8)),
    ],
  },
}
const swept = 'Ask user-7 (user-7, user-7@example.com or user-8@example.com), says the editor on redacted.'
const asked = (lines: string[]): string[] => lines.filter((line) => line.includes('/user/user') && !line.includes('page%5B')).map((line) => decodeURIComponent(line))

describe('an account that is left out', () => {
  it('loses its names and its address in the text of a kept page, and gets the name it would have had', async () => {
    const { code, out, resources, everything, report } = await record(site)
    expect(code, out.join('\n')).toBe(0)
    expect(resources('user--user')!.map(({ id }) => id)).toEqual(['ann'])
    expect(resources('node--page')!.map(({ attributes }) => attributes)).toEqual([{
      status: true, title: 'Thanks to user-7', body: { value: swept, format: 'basic_html', processed: `<p>${swept}</p>` }, metatag: [{ tag: 'meta', attributes: { name: 'description', content: swept } }],
    }])
    expect(everything()).not.toMatch(/planter|bea@/i)
    const { json, markdown } = report()!
    expect(json.sweep.hits.replaced).toMatchObject({ 'node--page.title': 2, 'node--page.body': 20, 'node--page.metatag': 10 })
    // A name that is a word for a role stays, and is counted.
    expect(json.sweep.hits.common).toMatchObject({ 'node--page.body': 4 })
    expect(json.accountsSearched).toBe(2)
    expect(markdown).toContain('Accounts that are not in the snapshot and whose names and addresses were looked for too: 2.')
    expect(out).toContain('Accounts that are not kept, read so that their names and addresses can be looked for: 2')
  })

  it('is asked for with others at once, in one language, and by its id where that list lacks it', async () => {
    const { lines } = await record(site)
    const list = 'GET /jsonapi/user/user?filter[ids][condition][path]=id&filter[ids][condition][operator]=IN&filter[ids][condition][value][]=bea&filter[ids][condition][value][]=cy'
    expect(asked(lines()).filter((line) => /bea|cy/.test(line))).toEqual([list])
    expect(lines().join()).not.toContain('/user/user/di')
    const encoded = `/jsonapi/user/user?${new URL(list.slice(4), 'http://site.test').search.slice(1).replaceAll('[', '%5B').replaceAll(']', '%5D')}`
    for (const refused of [{ status: 403, body: {} }, { body: { data: [] } }]) {
      const alone = await record({ ...site, more: { [encoded]: refused } })
      expect(asked(alone.lines()).filter((line) => /bea|cy/.test(line))).toEqual([list, 'GET /jsonapi/user/user/bea', 'GET /jsonapi/user/user/cy'])
      expect(alone.everything()).not.toContain('Planter')
    }
  })

  it('is looked for where the config keeps no account, or only those that a visitor reads', async () => {
    const none = await record(site, { users: { keep: 'none' } })
    expect(none.resources('user--user')).toBeUndefined()
    expect(none.report()!.json.accountsSearched).toBe(3)
    expect(none.everything()).not.toContain('Planter')
    // All of them are read here, and one is then left out as a visitor does not read it.
    const hidden: Site = { types: { ...site.types, 'user--user': site.types['user--user']!.map((one) => one.resource.id === 'bea' ? { ...one, visitor: 'none' } : one) } }
    const all = await record(hidden, { users: { keep: 'all' }, types: { 'user--user': 'seen' } })
    expect(all.resources('user--user')!.map(({ id }) => id)).toEqual(['ann', 'cy', 'di'])
    expect(all.report()!.json.accountsSearched).toBe(1)
    expect(all.everything()).not.toContain('Planter')
  })

  it('changes nothing of what is looked for of a kept account', async () => {
    const shared = { ...row('node--page', 'open', { status: true, body: 'The Night shift 4 of Ann Grower' }, by('ann', 2)) }
    const { resources } = await record({ types: { ...site.types, 'node--page': [shared, draft('draft', by('bea', 7))] } })
    expect(resources('node--page')![0]!.attributes!.body).toBe('The redacted of user-2')
  })

  it('is not read where the accounts keep their names', async () => {
    const { lines, report, resources } = await record(site, { users: { anonymise: false } })
    expect(asked(lines()).filter((line) => /bea|cy/.test(line))).toEqual([])
    expect(resources('node--page')![0]!.attributes!.title).toBe('Thanks to Bea Planter')
    expect(report()!.markdown).not.toContain('Accounts that are not in the snapshot')
  })
})
