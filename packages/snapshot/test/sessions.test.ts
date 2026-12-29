import { describe, expect, it } from 'vitest'
import { checkAccounts, createSessions } from '../src/authoring/sessions'
import type { SiteClient } from '../src/site/client'

/** A site that signs anyone in, answers each logout with the next status, and lists the requests it gets. */
const site = (...logouts: number[]): { client: SiteClient, requests: string[] } => {
  const requests: string[] = []
  const request: SiteClient['request'] = (path, init) => {
    requests.push(`${init?.method ?? 'GET'} ${path}`)
    if (path.startsWith('/user/logout')) return Promise.resolve(new Response(null, { status: logouts.shift() ?? 204 }))
    const { name } = JSON.parse(String(init?.body)) as { name: string }
    return Promise.resolve(new Response(JSON.stringify({ logout_token: `${name}+out` }), { headers: { 'set-cookie': `SESS=${name}; HttpOnly` } }))
  }
  return { client: { request } as SiteClient, requests }
}

describe('the sessions of a build', () => {
  it('are each signed out with the token login gave, though one is refused', async () => {
    const { client, requests } = site(403, 204)
    const sessions = createSessions(client)
    expect((await sessions.signIn('ann', 'a')).cookie).toBe('SESS=ann')
    await sessions.signIn('bob', 'b')
    expect(await sessions.signOutAll()).toEqual(['/user/logout answered 403 to ann: the session would stay open.'])
    expect(requests.slice(2)).toEqual(['POST /user/logout?_format=json&token=ann%2Bout', 'POST /user/logout?_format=json&token=bob%2Bout'])
  })

  it('are signed out once, so one closed early is not asked for again', async () => {
    const { client, requests } = site()
    const sessions = createSessions(client)
    const { signOut } = await sessions.signIn('ann', 'a')
    expect(await signOut()).toBeUndefined()
    expect(await sessions.signOutAll()).toEqual([])
    expect(requests).toHaveLength(2)
  })
})

describe('a sign-in the site refuses', () => {
  const refusing = (status: number, body: string): Promise<unknown> => createSessions({ request: () => Promise.resolve(new Response(body, { status })) } as unknown as SiteClient).signIn('ann', 'a')

  it('names flood control when that is what refused it', async () => {
    const refused = refusing(403, '{"message":"Too many failed login attempts from your IP address. This IP address is temporarily blocked."}')
    await expect(refused).rejects.toThrow('Drupal\'s flood control blocked the sign-in of ann, after too many failed logins')
    await expect(refused).rejects.toThrow('empty the `flood` table')
  })

  it('names the status when anything else did', async () => {
    await expect(refusing(400, '{"message":"Unrecognized username or password."}')).rejects.toThrow('ann could not sign in: /user/login answered 400.')
  })
})

describe('the accounts a build reads as', () => {
  const identities = { accounts: [{ name: 'ann', password: 'a' }, { name: 'bob' }], consumers: [] }
  const auth = { tokenUrl: 'http://site.test/oauth/token', clientId: 'c', clientSecret: 's' }

  it('pass when each has a password', () => {
    expect(() => { checkAccounts({ identities, auth, oracle: ['/jsonapi', '@ann /jsonapi'], accountAccess: ['ann'] }) }).not.toThrow()
  })

  it('are refused by the option that names one without', () => {
    expect(() => { checkAccounts({ identities, auth, oracle: ['@bob /jsonapi'] }) }).toThrow('The requests file asks as bob')
    expect(() => { checkAccounts({ identities, auth, accountAccess: ['bob'] }) }).toThrow('accountAccess names bob')
  })
})
