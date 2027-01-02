import { describe, expect, it } from 'vitest'
import { accountScript, consumerScript, php } from '../src/accounts'

describe('a value as PHP', () => {
  it('is JSON in a single-quoted string, which neither a quote nor a backslash ends', () => {
    expect(php("O'Neil")).toBe(`json_decode('"O\\'Neil"', TRUE)`)
    expect(php(String.raw`a\b`)).toBe(String.raw`json_decode('"a\\\\b"', TRUE)`)
  })
})

describe('the script that has an account in the Drupal', () => {
  it('sets the password only where it is not that one already, and the roles the account lacks', () => {
    const script = accountScript({ name: 'ann', password: 'secret', roles: ['editor'] })
    expect(script).toContain(`check(${php('secret')}, $user->getPassword() ?? '')) { $user->setPassword(${php('secret')}); $stale = TRUE; }`)
    expect(script).toContain(`array_diff(${php(['editor'])}, $user->getRoles())`)
    expect(script).toContain('if ($stale) $user->save();')
  })

  it('leaves the password alone for an account that names none, and asks for no roles', () => {
    const script = accountScript({ name: 'ann' })
    expect(script).not.toContain('setPassword')
    expect(script).toContain(`array_diff(${php([])}, `)
  })
})

describe('the script that has a consumer in the Drupal', () => {
  it('creates its scopes, then sets its secret, grants, redirects and user', () => {
    const script = consumerScript({ clientId: 'app', secret: 'shh', confidential: true, pkce: true, grants: ['authorization_code'], redirectUris: ['http://app.test/callback'], scopes: { editor: 'content_editor' }, user: 'ann' })
    expect(script).toContain(`foreach (${php([['editor', 'content_editor']])} as [$id, $role])`)
    expect(script).toContain(`$c->set('secret', ${php('shh')}); $c->set('confidential', TRUE); $c->set('pkce', TRUE); $c->set('grant_types', ${php(['authorization_code'])}); $c->set('redirect', ${php(['http://app.test/callback'])});`)
    expect(script).toContain(`loadByProperties(['name' => ${php('ann')}]); if ($u = reset($users)) $c->set('user_id', $u->id()); $c->save(); print 'ok';`)
  })

  it('sets no secret and no user for a public consumer that names neither', () => {
    const script = consumerScript({ clientId: 'app', grants: ['password'] })
    expect(script).not.toContain("set('secret'")
    expect(script).not.toContain("set('user_id'")
    expect(script).toContain("$c->set('confidential', FALSE); $c->set('pkce', FALSE);")
  })
})
