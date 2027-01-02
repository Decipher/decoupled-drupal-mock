/** Holds the rules for unpublished content against what a real Drupal answered, for each account on both probe sites. */

import type { Resource } from 'decoupled-drupal-mock'
import { describe, expect, it } from 'vitest'
import { isUnpublished, rulesFor } from '../src/sanitize/unpublished'
import type { Alternative } from '../src/sanitize/unpublished'
import { answersOf, sites } from './unpublished-probe/read'
import type { ProbeAnswer, SiteName } from './unpublished-probe/read'

const SITES = sites()
const RUNS: Array<[string, SiteName, number]> = [
  ['matrix-with-moderation-debug-off', 'with', 688], ['matrix-with-moderation-debug-on', 'with', 688],
  ['matrix-without-moderation-debug-off', 'without', 516], ['matrix-without-moderation-debug-on', 'without', 516],
  ['paging-with-moderation-debug-off', 'with', 110], ['paging-with-moderation-debug-on', 'with', 110],
  ['paging-without-moderation-debug-off', 'without', 88], ['paging-without-moderation-debug-on', 'without', 88],
]

/** What one account got of one unpublished resource by one request, with every page of a list together. */
interface Case { account: string | null, permissions: string[], entity: string, whose: string, kind: string, query: string, isOwn: boolean, isGiven: boolean }

const idsIn = ({ kind, body: { data, included = [] } }: ProbeAnswer): string[] => (kind === 'include' ? included : [data ?? []].flat() as Resource[]).map(({ id }) => id)

const casesOf = (run: string, name: SiteName): Case[] => {
  const { entities, accounts, visitor } = SITES[name]
  const cases = new Map<string, Case>()
  for (const answer of answersOf(run)) {
    const { account, kind = '', query = '', what, targets = {}, permissions } = answer
    // The first account may do all, whatever its roles hold. A relationship names its targets to everyone.
    if (kind === 'router' || kind === 'relationship' || (account && !permissions) || query === 'filter[status]=1') continue
    const given = idsIn(answer)
    for (const [whose, id] of Object.entries(targets)) {
      const entity = Object.keys(entities).find((type) => entities[type]![id])!
      const key = [account, kind, query, what, id, Object.keys(targets).join()].join(' ')
      const known = cases.get(key)
      const uid = entities[entity]![id]!.uid
      cases.set(key, { account, permissions: permissions ?? visitor, entity, whose, kind, query, isOwn: uid !== null && account !== null && accounts[account] === uid, isGiven: !!known?.isGiven || given.includes(id) })
    }
  }
  return [...cases.values()]
}

const meets = (alternatives: Alternative[], { permissions, isOwn }: Pick<Case, 'permissions' | 'isOwn'>): boolean =>
  alternatives.some((alternative) => (!alternative.own || isOwn) && alternative.permissions.every((permission) => permissions.includes(permission)))

/** Whether the second rule is for a request: a list that is filtered, or sorted by anything but its id. */
const isListed = ({ kind, query }: Case): boolean => ['collection', 'paged'].includes(kind) && query !== '' && !/^sort=-?(id|drupal_internal__(nid|mid|id|tid))$/.test(query)

const rulesOn = (name: SiteName, entity: string) => rulesFor(entity, { core: SITES[name].core, moderated: SITES[name].contentModeration })!

/**
 * Where Drupal gives more than the rules say. A list of media that is only sorted has the unpublished items an account may
 * read, and one that is filtered has not. The rules treat both as the filtered one.
 */
const MEDIA_MORE = ['collection sort=-created', 'paged sort=-created']

describe.each(RUNS)('the rules and %s', (run, name, count) => {
  const cases = casesOf(run, name)

  it('says of each account whether it gets each unpublished resource, and in which lists', () => {
    const wrong = cases.filter((one) => {
      const rules = rulesOn(name, one.entity)
      return meets(isListed(one) ? rules.listed : rules.read, one) !== one.isGiven
    })
    const isKnown = ({ entity, kind, query, isGiven }: Case): boolean => entity === 'media' && isGiven && MEDIA_MORE.includes(`${kind} ${query}`)
    expect(wrong.filter((one) => !isKnown(one))).toEqual([])
    const more = wrong.filter(isKnown).map(({ permissions, whose, kind }) => `${permissions.filter((permission) => permission !== 'access content').join()}, ${whose}, ${kind}`).sort()
    const own = ['view own unpublished media, own, collection', 'view own unpublished media, own, paged']
    const any = ['other', 'own'].flatMap((whose) => ['collection', 'paged'].map((kind) => `view any unpublished content, ${whose}, ${kind}`))
    expect(more).toEqual(run.startsWith('paging') ? [] : name === 'with' ? [...any, ...own] : own)
    expect(cases.length).toBe(count)
  })
})

describe('the rules and a node that is unpublished in one language', () => {
  // The lists are not here. Drupal looks at every translation of a node there, and the rules are for one copy.
  it('says who reads the copy of each language by its id', () => {
    const { ids, visitor } = SITES.with
    const answers = answersOf('translations-with-moderation').filter(({ request }) => request === 'single')
    const copies = new Map(answers.flatMap(({ node, lang, body: { data } }) => data ? [[`${node} ${lang}`, data as Resource] as const] : []))
    expect(copies.size).toBe(8)
    for (const { node, lang, permissions, status, url } of answers) {
      expect(url).toContain(ids[node!])
      const isRead = !isUnpublished(copies.get(`${node} ${lang}`)!) || meets(rulesOn('with', 'node').read, { permissions: permissions ?? visitor, isOwn: false })
      expect(status === 200, `${node} in ${lang} with ${permissions?.join()}`).toBe(isRead)
    }
  })
})
