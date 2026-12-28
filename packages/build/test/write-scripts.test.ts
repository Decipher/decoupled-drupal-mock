import { describe, expect, it } from 'vitest'
import { runScripts } from '../src/authoring/write-scripts'
import type { Identities } from 'decoupled-drupal-mock'
import type { RecordedWrite, WriteScript } from 'decoupled-drupal-mock/recorded-writes'
import type { RecordContext } from '../src/record/context'

const identities: Identities = {
  accounts: [{ name: 'editor' }],
  consumers: [{ clientId: 'app', secret: 's', user: 'editor', grants: ['client_credentials'], scopes: { edit: 'editor' } }],
}
const create = { method: 'POST', path: '/jsonapi/node/page', body: { data: { type: 'node--page' } } }

/** A site that gives a token and creates a page, and answers a DELETE with a status. It keeps each request it gets. */
const start = (deleted = 204): { context: RecordContext, requests: string[], recorded: () => RecordedWrite[] | undefined } => {
  const requests: string[] = []
  let recorded: RecordedWrite[] | undefined
  const context = {
    client: {
      request: (path: string, init: RequestInit) => {
        const { authorization = 'none' } = init.headers as Record<string, string>
        requests.push(`${init.method} ${path} ${path === '/oauth/token' ? String(init.body as URLSearchParams) : authorization}`)
        if (path === '/oauth/token') return Promise.resolve(new Response('{"access_token":"theirs"}'))
        if (init.method === 'DELETE') return Promise.resolve(new Response(null, { status: deleted }))
        return Promise.resolve(new Response('{"data":{"id":"new"}}', { status: 201, headers: { 'content-type': 'application/vnd.api+json; charset=utf-8', location: 'http://site.test/jsonapi/node/page/new?resourceVersion=id%3A1' } }))
      },
    },
    snapshot: { recordOracle: (_file: string, body: RecordedWrite[]) => { recorded = body } },
    log: () => undefined,
    pathOf: (href: string) => href.replace('http://site.test', ''),
    authorized: () => ({ authorization: 'Bearer build' }),
    options: { defaultLanguage: 'en' },
    languages: {},
  } as unknown as RecordContext
  return { context, requests, recorded: () => recorded }
}

describe('a write script', () => {
  it('sends each step with its account\'s one token, and deletes what it created as the build', async () => {
    const { context, requests, recorded } = start()
    const script: WriteScript = { name: 'pages', as: 'editor', steps: [create, { ...create, as: 'anonymous' }, create] }
    await runScripts(context, [script], identities)
    expect(requests).toEqual([
      'POST /oauth/token grant_type=client_credentials&client_id=app&client_secret=s&scope=edit',
      'POST /jsonapi/node/page Bearer theirs',
      'POST /jsonapi/node/page none',
      'POST /jsonapi/node/page Bearer theirs',
      ...Array<string>(3).fill('DELETE /jsonapi/node/page/new Bearer build'),
    ])
    expect(recorded()?.[0]?.answers.map(({ status, headers }) => [status, headers['content-type']])).toEqual(Array(3).fill([201, 'application/vnd.api+json']))
  })

  it('deletes what it created when a later step stops it, and records nothing', async () => {
    const { context, requests, recorded } = start()
    const script: WriteScript = { name: 'broken', as: 'anonymous', steps: [create, { method: 'GET', path: '/node/{1.data.missing}' }] }
    await expect(runScripts(context, [script], identities)).rejects.toThrow('{1.data.missing} is not in the answer of step 1.')
    expect(requests.at(-1)).toBe('DELETE /jsonapi/node/page/new Bearer build')
    expect(recorded()).toBeUndefined()
  })

  it('stops the build when the site keeps what it created', async () => {
    const { context } = start(403)
    await expect(runScripts(context, [{ name: 'kept', as: 'anonymous', steps: [create] }], identities)).rejects.toThrow('DELETE /jsonapi/node/page/new answered 403')
  })

  it('stops when no consumer acts as its account', async () => {
    const { context, requests } = start()
    await expect(runScripts(context, [{ name: 'nobody', as: 'visitor', steps: [create] }], identities)).rejects.toThrow('No consumer with the client credentials grant acts as "visitor".')
    expect(requests).toEqual([])
  })
})
