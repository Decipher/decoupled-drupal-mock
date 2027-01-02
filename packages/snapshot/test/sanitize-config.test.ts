import { describe, expect, it } from 'vitest'
import { redactConfig } from '../src/sanitize/config-values'
import { DEFAULTS } from '../src/sanitize/defaults'
import { createPolicy } from '../src/sanitize/policy'
import type { SanitizeRules } from '../src/sanitize/policy'
import { replaceValues } from '../src/sanitize/replace'

describe('a value of configuration', () => {
  it.each(['pass', 'user_pass', 'password', 'passwd', 'dbPassword', 'secret', 'client-secret', 'clientSecret', 'token', 'api_token', 'tokens', 'accesstoken', 'api_key', 'apikey', 'API_KEY', 'api-key', 'privateKey', 'credentials', 'dsn', 'mail_dsn'])('is a secret under the key %s', (key) => {
    expect(redactConfig({ [key]: 'x' }, 'settings')).toEqual({ value: { [key]: '<redacted>' }, paths: [`settings.${key}`] })
  })

  it.each(['bypass', 'compass', 'passage', 'tokenize', 'tokenized', 'tokenise', 'secretary', 'key', 'author'])('is no secret under the key %s', (key) => {
    expect(redactConfig({ [key]: 'x' }, 'settings')).toEqual({ value: { [key]: 'x' }, paths: [] })
  })

  it('keeps its JSON kind at any depth below a secret', () => {
    const value = { token: { value: 'x', length: 9, on: true, none: null, empty: '', zero: 0, list: ['y', { z: 'z' }] } }
    expect(redactConfig(value, 'settings')).toEqual({
      value: { token: { value: '<redacted>', length: 0, on: true, none: null, empty: '', zero: 0, list: ['<redacted>', { z: '<redacted>' }] } },
      paths: ['value', 'length', 'list.0', 'list.1.z'].map((path) => `settings.token.${path}`),
    })
    expect(redactConfig('x', 'api_key')).toEqual({ value: '<redacted>', paths: ['api_key'] })
  })

  it('has one address for every one, and leaves text with one in it', () => {
    const { value } = redactConfig(['sam@site.test', ' sam@mail.site.test ', 'Write to sam@site.test', 'logo@2x.png', '@service.name', 'sam@site', '[site:mail]'], 'recipients')
    expect(value).toEqual(['redacted@example.com', 'redacted@example.com', 'Write to sam@site.test', 'logo@2x.png', '@service.name', 'sam@site', '[site:mail]'])
  })

  it('gives no address in the path of what it replaced', () => {
    expect(redactConfig({ 'sam@site.test': { token: 'x' } }, 'settings').paths).toEqual(['settings.*.token'])
  })
})

describe('a configuration entity', () => {
  const attributes = { mail: 'sam@site.test', register_email: 'on_register', hostname: 'mail.site.test', settings: { token: 'x', note: 'n' }, label: 'Sam' }
  const replaced = (rules: SanitizeRules = {}, config = true) => replaceValues({ type: 'acme--acme', id: '1', attributes }, { policy: createPolicy(rules, DEFAULTS), kindOf: () => undefined, keyOf: () => '1', isConfig: () => config })

  it('takes the rule for configuration before the one for the name of an email field', () => {
    const { resource, changes } = replaced()
    expect(resource.attributes).toEqual({ mail: 'redacted@example.com', register_email: 'on_register', hostname: '192.0.2.1', settings: { token: '<redacted>', note: 'n' }, label: 'Sam' })
    expect(changes).toMatchObject([
      { field: 'mail', by: 'configuration', rule: 'secrets', paths: ['mail'] },
      { field: 'hostname', by: 'name' },
      { field: 'settings', by: 'configuration', paths: ['settings.token'] },
    ])
  })

  it('takes the rules of the config first', () => {
    const { resource, changes } = replaced({ fields: { 'acme--acme.mail': 'keep', 'acme--acme.settings.token': 'keep', 'acme--acme.settings.note': 'redact' } })
    expect(resource.attributes).toMatchObject({ mail: 'sam@site.test', settings: { token: 'x', note: 'redacted' } })
    expect(changes.map(({ field }) => field)).toEqual(['hostname', 'settings'])
  })

  it('is told from content, whose keys say nothing', () => {
    expect(replaced({}, false).resource.attributes!.settings).toEqual({ token: 'x', note: 'n' })
  })

  it('can have a rule for a property where it has no secret', () => {
    const { changes } = replaceValues({ type: 'acme--acme', id: '1', attributes: { settings: { note: 'n' } } }, { policy: createPolicy({ fields: { 'acme--acme.settings.note': 'null' } }, DEFAULTS), kindOf: () => undefined, keyOf: () => '1', isConfig: () => true })
    expect(changes).toMatchObject([{ field: 'settings', property: 'note', by: 'config', replacement: { note: null } }])
  })
})
