import { describe, expect, it } from 'vitest'
import { NEGOTIATION_SCRIPT, negotiationOf } from '../src/negotiation'

describe('the interface language negotiation a build records', () => {
  it('keeps the methods in the order the site prints them', () => {
    const asked: string[] = []
    const drush = (script: string): string => {
      asked.push(script)
      return '["language-user-admin","language-user","language-url","language-selected"]'
    }
    expect(negotiationOf(drush)).toEqual({ interface: ['language-user-admin', 'language-user', 'language-url', 'language-selected'] })
    expect(asked).toEqual([NEGOTIATION_SCRIPT])
  })

  it('records nothing for a site that enables no method, so the engine follows the URL', () => {
    expect(negotiationOf(() => '[]')).toBeUndefined()
  })
})
