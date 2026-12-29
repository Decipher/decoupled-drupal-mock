import { createHash } from 'node:crypto'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { createDrupal } from '../src'
import { loadDump } from '../src/load'
import { checkPath } from '../src/paths'
import type { Document, Dump, HiddenField, HiddenFields, HiddenOutcome, Resource } from '../src'
import { dump } from './dump'

// Drupal's own words, as a recording of Umami holds them.
const MAIL = 'The current user is not authorized to filter by the `mail` field, given in the path `mail`.'
const hiddenFields: HiddenFields = {
  'user--user': {
    visitor: {
      status: { state: 'refused', detail: MAIL.replaceAll('mail', 'status') },
      mail: { state: 'refused', detail: `${MAIL} A reason.` },
      name: { state: 'empty', sort: { state: 'allowed' } },
    },
  },
}

/** A recording of what a visitor reads: no module lets a user be filtered, and the fields each has are these. */
const recorded = (of: (user: Resource) => Partial<Resource>): Dump => ({
  ...dump,
  filters: { 'node--page': {}, 'user--user': {} },
  hiddenFields,
  access: { en: { 'user--user': { unfilterable: true } } },
  resources: {
    ...dump.resources,
    en: { ...dump.resources.en, 'user--user': dump.resources.en!['user--user']!.map((user): Resource => ({ type: user.type, id: user.id, ...of(user) })) },
  },
})
const recording = recorded(() => ({ attributes: { display_name: 'A user' } }))
// The accounts that sign in are found by their names, and read by their roles.
const named = recorded(({ attributes, relationships }) => ({ attributes: { name: attributes?.name }, ...(relationships ? { relationships } : {}) }))

const asked = (from: Dump) => {
  const drupal = createDrupal(from, { baseUrl: 'https://drupal.test' })
  return async (path: string, account?: string): Promise<{ status: number, detail?: string | undefined, count?: number }> => {
    const response = await drupal.fetch(`https://drupal.test/jsonapi/${path}`, { headers: account ? { authorization: `Bearer ${drupal.tokenFor(account).access}` } : {} })
    const body = await response.json() as Document
    return body.errors ? { status: response.status, detail: body.errors[0]!.detail } : { status: response.status, count: (body.data as Resource[]).length }
  }
}

describe('a filter or sort by a field the reader does not see', () => {
  const ask = asked(recording)

  it('refuses what Drupal refused, in its words, naming the path that was asked', async () => {
    expect(await ask('user/user?filter[status]=1')).toEqual({ status: 403, detail: MAIL.replaceAll('mail', 'status') })
    const through = { status: 403, detail: 'The current user is not authorized to filter by the `mail` field, given in the path `uid.entity:user.mail`. A reason.' }
    expect(await ask('node/page?filter[uid.mail]=x')).toEqual(through)
    expect(await ask('node/page?sort=uid.mail')).toEqual(through)
    expect(await ask('node/page?sort=-uid.entity.mail')).toEqual(through)
  })

  it('answers with an empty list where Drupal matches nothing, whatever is asked of the field', async () => {
    for (const path of ['user/user?filter[name]=x', 'node/page?filter[uid.name]=x', 'node/page?filter[a][condition][path]=uid.name&filter[a][condition][operator]=IS%20NULL']) {
      expect(await ask(path)).toEqual({ status: 200, count: 0 })
    }
  })

  it('lists every resource for a sort Drupal allows', async () => {
    const every = await ask('node/page')
    expect(every.count).toBeGreaterThan(0)
    expect(await ask('node/page?sort=uid.name')).toEqual(every)
  })

  it('answers whether a relationship is there at all, of what a visitor may not filter too', async () => {
    const drupal = asked({ ...recording, filters: { ...recording.filters, 'node--page': { specifiers: { uid: ['id', 'meta.drupal_internal__target_id'], path: ['alias'] } } } })
    const having = (field: string, operator: string) => `node/page?filter[a][condition][path]=${field}&filter[a][condition][operator]=${encodeURIComponent(operator)}`
    const pages = recording.resources.en!['node--page']!
    const owned = pages.filter((page) => page.relationships?.uid?.data).length
    expect(owned).toBeGreaterThan(0)
    expect(await drupal(having('uid', 'IS NOT NULL'))).toEqual({ status: 200, count: owned })
    expect(await drupal(having('uid', 'IS NULL'))).toEqual({ status: 200, count: pages.length - owned })
    expect(await drupal(having('path', 'IS NULL'))).toMatchObject({ status: 400, detail: expect.stringContaining('is incomplete') })
  })

  it('refuses a signed-in user who does not administer users as it does a visitor', async () => {
    expect(await asked(named)('user/user?filter[status]=1', 'umami')).toEqual({ status: 403, detail: MAIL.replaceAll('mail', 'status') })
    expect((await asked(named)('node/page?sort=uid.name', 'umami')).status).toBe(200)
  })

  it('still says that a field nothing was recorded of does not exist, as a dump without the key does of each', async () => {
    const missing = (field: string) => ({ status: 400, detail: `Invalid nested filtering. The field \`${field}\`, given in the path \`${field}\`, does not exist.` })
    expect(await ask('user/user?filter[nope]=x')).toEqual(missing('nope'))
    // The recording asked as a visitor alone.
    expect(await asked(named)('user/user?filter[mail]=x', 'admin')).toEqual(missing('mail'))
    const { hiddenFields: _, ...older } = recording
    expect(await asked(older)('user/user?filter[mail]=x')).toEqual(missing('mail'))
  })
})

describe('what a path to a hidden field must end with', () => {
  const check = (hidden: Record<string, HiddenField>, path: string, sorts = false) => checkPath({
    filters: () => ({}),
    fields: () => new Set(['title']),
    targets: () => undefined,
    refuses: () => true,
    hidden: (_, field) => hidden[field],
  }, 'node--page', path, { sorts })
  const link: HiddenField = { state: 'incomplete', specifiers: ['uri', 'title'], below: { path: 'link.uri', state: 'failed', detail: 'No such column' } }
  const owner: HiddenField = { state: 'incomplete', specifiers: ['id', 'meta.drupal_internal__target_id'] }

  it('names the specifiers Drupal named, and answers the one that was asked', () => {
    expect(check({ link }, 'link')).toMatchObject({ status: 400, detail: expect.stringContaining('it must end with one of the following specifiers: `uri`, `title`.') })
    expect(check({ link }, 'link.nope')).toMatchObject({ status: 400, detail: expect.stringContaining('Must be one of the following property names: `uri`, `title`.') })
    expect(check({ link }, 'link.uri')).toEqual({ status: 500, detail: 'No such column' })
    expect(check({ link }, 'link.title')).toBeUndefined()
  })

  it('takes a path on through a relationship, whose types are not known', () => {
    expect(check({ owner }, 'owner')).toMatchObject({ status: 400 })
    for (const path of ['owner.id', 'owner.name', 'owner.meta.drupal_internal__target_id']) expect(check({ owner }, path)).toBeUndefined()
  })

  it('answers a field Drupal fails on or does not have, and a sort by its own answer', () => {
    expect(check({ odd: { state: 'failed', detail: 'Broken' } }, 'odd')).toEqual({ status: 500, detail: 'Broken' })
    expect(check({ odd: { state: 'failed' } }, 'odd')).toEqual({ status: 500, detail: 'Drupal failed to answer.' })
    expect(check({ odd: { state: 'missing' } }, 'odd')).toMatchObject({ status: 400, detail: expect.stringContaining('does not exist') })
    const odd: HiddenField = { state: 'allowed', sort: { state: 'failed', detail: 'Not sortable' } }
    expect(check({ odd }, 'odd')).toBeUndefined()
    expect(check({ odd }, 'odd', true)).toEqual({ status: 500, detail: 'Not sortable' })
  })
})

describe('what a recording says of a path below a hidden field', () => {
  const below = (outcome: HiddenOutcome, sort?: HiddenOutcome): Record<string, HiddenField> => ({ link: { state: 'incomplete', specifiers: ['uri'], below: { path: 'link.uri', ...outcome, ...(sort ? { sort } : {}) } } })
  const check = (hidden: Record<string, HiddenField>, path: string, sorts = false) => checkPath({ filters: () => ({}), fields: () => undefined, targets: () => undefined, refuses: () => true, hidden: (_, field) => hidden[field] }, 'node--page', path, { sorts })

  it('refuses the path that was refused, in Drupal\'s words', () => {
    expect(check(below({ state: 'refused', detail: MAIL }), 'link.uri')).toEqual({ status: 403, detail: MAIL.replace('path `mail`', 'path `link.uri`') })
  })

  it('answers a sort by what the sort was answered, and a filter by the filter', () => {
    const [failed, allowed]: HiddenOutcome[] = [{ state: 'failed' }, { state: 'allowed' }]
    for (const [hidden, filtered, sorted] of [[below(failed!, allowed), 500, undefined], [below(allowed!, failed), undefined, 500]] as const) {
      expect(check(hidden, 'link.uri')?.status).toBe(filtered)
      expect(check(hidden, 'link.uri', true)?.status).toBe(sorted)
    }
  })

  it('says that a path is missing where Drupal did, for a filter or a sort', () => {
    const [missing, allowed]: HiddenOutcome[] = [{ state: 'missing' }, { state: 'allowed' }]
    expect(check(below(missing!), 'link.uri')).toEqual({ status: 400, detail: 'Invalid nested filtering. The field `uri`, given in the path `link.uri`, does not exist.' })
    for (const [hidden, filtered, sorted] of [[below(missing!, allowed), 400, undefined], [below(allowed!, missing), undefined, 400]] as const) {
      expect(check(hidden, 'link.uri')?.status).toBe(filtered)
      expect(check(hidden, 'link.uri', true)?.status).toBe(sorted)
    }
  })

  it('fails by the id of a relationship as Drupal did, and not by a path past it', () => {
    const by = (outcome: HiddenOutcome, sort?: HiddenOutcome): Record<string, HiddenField> => ({ uid: { state: 'incomplete', specifiers: ['id'], below: { path: 'uid.id', ...outcome, ...(sort ? { sort } : {}) } } })
    expect(check(by({ state: 'failed', detail: 'Broken' }), 'uid.id')).toEqual({ status: 500, detail: 'Broken' })
    expect(check(by({ state: 'allowed' }, { state: 'failed', detail: 'Broken' }), 'uid.id', true)).toEqual({ status: 500, detail: 'Broken' })
    expect(check(by({ state: 'failed', detail: 'Broken' }), 'uid.id.extra')).toMatchObject({ status: 400 })
  })

  it('says that a field is missing where the dump has no resource to tell by', () => {
    expect(check({ odd: { state: 'missing' } }, 'odd')).toMatchObject({ status: 400 })
  })

  it('finds nothing by a field that some resources have, a missing value included', async () => {
    const page = { 'node--page': { visitor: { revision_default: { state: 'allowed' }, revision_log: { state: 'empty' }, ...below({ state: 'allowed' }) } } } as HiddenFields
    const ask = asked({ ...recording, hiddenFields: page })
    const every = (await ask('node/page')).count
    const without = (field: string) => ask(`node/page?filter[a][condition][path]=${field}&filter[a][condition][operator]=IS%20NULL`)
    expect(await without('revision_default')).toEqual({ status: 200, count: 0 })
    expect(await without('link.uri')).toEqual({ status: 200, count: 0 })
    expect(await without('revision_log')).toEqual({ status: 200, count: every })
  })
})

describe('loading a recording with hidden fields', () => {
  it('keeps them apart from the resource types', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ddm-hidden-'))
    const filters = gzipSync(JSON.stringify({ 'user--user': {}, hiddenFields }))
    writeFileSync(join(dir, 'filters.json.gz'), filters)
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ ...dump.manifest, files: { 'filters.json.gz': createHash('sha256').update(filters).digest('hex') } }))
    const loaded = loadDump(dir)
    expect(loaded.filters).toEqual({ 'user--user': {} })
    expect(loaded.hiddenFields).toEqual(hiddenFields)
  })
})
