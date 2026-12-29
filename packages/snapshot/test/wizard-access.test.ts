/** The wizard's test of an administrator's access: what it sends, and what it says. */

import { afterEach, describe, expect, it } from 'vitest'
import { openClient } from '../src/record/context'
import type { BuildAccess } from '../src/site/token'
import { testAccess } from '../src/wizard/access'
import { accessStep } from '../src/wizard/access-step'
import type { Session } from '../src/wizard/session'
import { closeServers, serve } from './serve'
import type { Answer, Seen } from './serve'

afterEach(closeServers)

const USERS = '/jsonapi/user/user?page%5Blimit%5D=1'
const user = (attributes: Record<string, unknown>): Answer => ({ body: { data: [{ type: 'user--user', id: 'u', attributes, relationships: { roles: { data: [] } } }] } })

/** Tests an access on a site that gives a token, and says who asked for what. */
const run = async (more: (request: Seen) => Answer | undefined, { auth, users = '/jsonapi/user/user' }: { auth?: BuildAccess, users?: string | null } = {}) => {
  const { base, seen } = await serve((request) => more(request) ?? (request.url === '/oauth/token' ? { body: { access_token: 'granted', expires_in: 300 } } : { body: { links: {} } }))
  const access = auth ?? { tokenUrl: `${base}/oauth/token`, clientId: 'snapshot', clientSecret: 'hush', scope: 'snapshot' }
  const client = openClient({ baseUrl: base, politeness: {}, auth: access }, { mode: 'read-only' })
  const result = await testAccess(client, { languages: { en: '' } }, users ?? undefined).then((found) => ({ ...found, text: found.lines.join('\n') }), (err: Error) => ({ passed: false, text: err.message, lines: [] }))
  return { ...result, seen: seen.map(({ method, url, headers }) => `${method} ${url} ${headers.authorization ?? 'as a visitor'}`) }
}

describe('the test of an access', () => {
  it('asks for one token, reads the index and one account with it, and the account as a visitor', async () => {
    const { passed, lines, seen } = await run(({ url, headers }) => url === USERS ? user(headers.authorization ? { name: 'a', mail: 'a@example.com' } : { display_name: 'a' }) : undefined)
    expect(seen).toEqual(['POST /oauth/token as a visitor', 'GET /jsonapi Bearer granted', `GET ${USERS} Bearer granted`, `GET ${USERS} as a visitor`])
    expect(passed).toBe(true)
    expect(lines).toEqual(['The site gave a token, which lasts 300 seconds. `record` asks for another when one runs out.', 'It reads more than a visitor: 3 fields of an account, where a visitor gets 2.'])
  })

  it('says when a visitor gets no account at all', async () => {
    const { passed, text } = await run(({ url, headers }) => url !== USERS ? undefined : headers.authorization ? user({ name: 'a' }) : { status: 403, body: { errors: [{}] } })
    expect(passed).toBe(true)
    expect(text).toContain('2 fields of an account, where a visitor gets none.')
  })

  it('does not pass a token that reads no more than a visitor', async () => {
    const { passed, text } = await run(({ url }) => url === USERS ? user({ display_name: 'a' }) : undefined)
    expect(passed).toBe(false)
    expect(text).toContain('It reads no more of an account than a visitor. Check its scope on the site, and the roles of its user.')
  })

  it('sends no token request for a token that was given', async () => {
    const { passed, text, seen } = await run(({ url, headers }) => url === USERS && headers.authorization ? user({ name: 'a' }) : undefined, { auth: { token: 'given' } })
    expect(seen.filter((line) => line.startsWith('POST'))).toEqual([])
    expect(passed).toBe(true)
    expect(text).toContain('The site takes the token. It cannot be renewed, so it has to outlast the recording.')
  })

  it('cannot compare without a type for accounts, and says so', async () => {
    const { passed, text, seen } = await run(() => undefined, { users: null })
    expect(passed).toBe(true)
    expect(text).toContain('The index lists no accounts, so whether it reads more than a visitor is not known.')
    expect(seen).toHaveLength(2)
  })

  it('says nothing of the time of a token that has none', async () => {
    const { text } = await run(({ url }) => url === '/oauth/token' ? { body: { access_token: 'granted' } } : undefined)
    expect(text).toContain('The site gave a token, and did not say how long it lasts.')
  })

  it('gives the reason of a site that refuses the client, without the secret', async () => {
    const { text, seen } = await run(({ url }) => url === '/oauth/token' ? { status: 401, body: { error: 'invalid_client', error_description: 'Client authentication failed' } } : undefined)
    expect(text).toBe('The token request failed: Client authentication failed.')
    expect(seen).toHaveLength(1)
  })
})

describe('the step of the access level', () => {
  it.each([
    ['http://www.example.org', { out: ['`site` is an http:// address, and the token would be sent there without encryption. Use https://, or set `"allowHttpCredentials": true` in the config to send it all the same.', 'The site is read as a visitor.'], asked: ['Access level'] }],
    ['https://staging.example.org', { out: [expect.stringContaining('An administrator reads drafts'), 'The site is read as a visitor.'], asked: ['Access level', 'Read as an administrator?'] }],
  ])('asks for no credential that could not be sent to %s', async (baseUrl, expected) => {
    const out: string[] = []
    const asked: string[] = []
    const draft: Partial<Session['draft']> = { baseUrl }
    await accessStep({ draft, secrets: {}, known: new Set(), env: {}, io: { stdout: (line: string) => { out.push(line) } }, questions: {
      choose: (label: string) => { asked.push(label); return Promise.resolve('administrator') },
      confirm: (label: string) => { asked.push(label); return Promise.resolve(false) },
      text: (label: string) => { asked.push(label); return Promise.resolve('') },
    } } as unknown as Session)
    expect({ out, asked }).toEqual(expected)
    expect(draft.access).toBeUndefined()
  })
})
