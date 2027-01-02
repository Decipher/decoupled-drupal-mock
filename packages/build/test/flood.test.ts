import { describe, expect, it } from 'vitest'
import { stopOnFlood } from '../src/authoring/flood'

describe('a flood control refusal', () => {
  // Each as its source words it: see the comment on the messages in flood.ts.
  it.each([
    ['the limit of an IP address', '{"message":"Access is blocked because of IP based flood prevention."}'],
    ['the limit of an account from one address', '{"message":"Too many failed login attempts from your IP address. This IP address is temporarily blocked."}'],
    ['the limit of an account from any address', '{"message":"There have been more than 5 failed login attempts for this account. It is temporarily blocked. Try again later or request a new password."}'],
    ['the login form, with a limit of one', '<p>There has been more than one failed login attempt for this account. It is temporarily blocked. Try again later or <a href="/user/password">request a new password</a>.</p>'],
    ['the password grant, in another language', '{"error":"flood_user_blocked","error_description":"Translated."}'],
    ['the password grant, for an IP address', '{"error":"flood_ip_blocked","error_description":"Translated."}'],
  ])('is known by %s', (_which, body) => {
    expect(() => { stopOnFlood('a login', 403, body) }).toThrow('Drupal\'s flood control blocked a login')
  })

  it('is not any other refusal, nor a page that quotes one', () => {
    expect(() => { stopOnFlood('a login', 403, '{"message":"The user has not been activated or is blocked."}') }).not.toThrow()
    expect(() => { stopOnFlood('a page', 200, 'Too many failed login attempts from your IP address.') }).not.toThrow()
  })
})
