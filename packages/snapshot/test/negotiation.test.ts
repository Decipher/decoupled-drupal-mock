import { describe, expect, it } from 'vitest'
import { NEGOTIATION_SCRIPT, negotiationOf } from '../src/negotiation'

describe('the interface language negotiation a build records', () => {
  it('keeps the methods in the order the site stores them, and leaves out a selected language of site_default', () => {
    const asked: string[] = []
    const drush = (script: string): string => {
      asked.push(script)
      return '{"methods":["language-user-admin","language-user","language-url","language-selected"],"selected":"site_default"}'
    }
    expect(negotiationOf(drush)).toEqual({ interface: ['language-user-admin', 'language-user', 'language-url', 'language-selected'] })
    expect(asked).toEqual([NEGOTIATION_SCRIPT])
  })

  it('records the language the site selects when it names one', () => {
    expect(negotiationOf(() => '{"methods":["language-selected","language-url"],"selected":"es"}')).toEqual({ interface: ['language-selected', 'language-url'], selected: 'es' })
  })

  it('records nothing for a site that enables no method, so the engine follows the URL', () => {
    expect(negotiationOf(() => '{"methods":[],"selected":null}')).toBeUndefined()
  })
})
