import { describe, expect, it } from 'vitest'
import { accountScript, php } from '../src/accounts'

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
