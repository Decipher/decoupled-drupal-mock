import { describe, expect, it } from 'vitest'
import { bannerLines } from '../src/banner'
import type { Snapshot } from '../src/types'
import { dump } from './dump'

describe('what serve prints under the line that says where it listens', () => {
  it('lists the index under each language, the router, the main menu, the token endpoint and the accounts', () => {
    expect(bannerLines(dump, 'http://127.0.0.1:3005')).toEqual([
      '  JSON:API (en)     http://127.0.0.1:3005/jsonapi',
      '  JSON:API (es)     http://127.0.0.1:3005/es/jsonapi',
      '  Decoupled Router  http://127.0.0.1:3005/router/translate-path?path=/',
      '  Main menu         http://127.0.0.1:3005/jsonapi/menu_items/main',
      '  OAuth token       http://127.0.0.1:3005/oauth/token',
      `  Accounts          ${dump.identities!.accounts.map((account) => account.name).join(', ')}`,
    ])
  })

  it('names only what the preset recorded, under the base URL it is given', () => {
    const { identities: _identities, ...rest } = dump
    const bare = { ...rest, manifest: { ...dump.manifest, languages: { en: '' }, drupal: { ...dump.manifest.drupal, modules: {} } }, recorded: {} }
    expect(bannerLines(bare, 'https://mock.example.com')).toEqual(['  JSON:API (en)  https://mock.example.com/jsonapi'])
  })

  it('drops a trailing slash from the base URL, as the engine does', () => {
    expect(bannerLines(dump, 'https://mock.example.com/')[1]).toBe('  JSON:API (es)     https://mock.example.com/es/jsonapi')
  })

  it('names a main menu recorded with a query, and the plain recording when there is one', () => {
    const queried = { ...dump, recorded: { 'GET /jsonapi/menu_items/main?filter%5Benabled%5D=1': dump.recorded['GET /jsonapi/menu_items/main']! } }
    expect(bannerLines(queried, 'http://127.0.0.1:3005')).toContain('  Main menu         http://127.0.0.1:3005/jsonapi/menu_items/main?filter%5Benabled%5D=1')
    const both = { ...dump, recorded: { ...queried.recorded, ...dump.recorded } }
    expect(bannerLines(both, 'http://127.0.0.1:3005')).toContain('  Main menu         http://127.0.0.1:3005/jsonapi/menu_items/main')
  })

  it('leaves out the accounts when the preset signs in none', () => {
    const lines = bannerLines({ ...dump, identities: { ...dump.identities!, accounts: [] } }, 'http://127.0.0.1:3005')
    expect(lines.at(-1)).toContain('OAuth token')
  })

  it('says whether a snapshot of a site was sanitized, and by which profile', () => {
    const first = (snapshot: unknown) => bannerLines({ ...dump, manifest: { ...dump.manifest, snapshot: snapshot as Snapshot } }, 'http://127.0.0.1:3005')[0]
    expect(first({ sanitize: { sanitized: true, profile: 'default' } })).toBe('  Snapshot          sanitized with the default profile')
    expect(first({ sanitize: { sanitized: true } })).toBe('  Snapshot          sanitized')
    const unsanitized = "  Snapshot          unsanitized: it can hold the site's private data"
    expect(first({ sanitize: { sanitized: false, profile: 'off' } })).toBe(unsanitized)
    // One that does not say so is not taken for a safe one.
    expect(first({})).toBe(unsanitized)
    expect(first({ sanitize: { sanitized: 'yes' } })).toBe(unsanitized)
  })

  it('dims the labels for a terminal', () => {
    expect(bannerLines(dump, 'http://127.0.0.1:3005', true)[0]).toBe('  \x1b[2mJSON:API (en)   \x1b[22m  http://127.0.0.1:3005/jsonapi')
  })
})
