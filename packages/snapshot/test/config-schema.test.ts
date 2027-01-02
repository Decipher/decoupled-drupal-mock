import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { AUTHOR_NEEDS, readConfig, schema } from '../src/config'
import type { Config } from '../src/config'
import { RENAMES } from '../src/config/renames'
import { KEYWORDS, validate } from '../src/config/validate'
import type { Schema } from '../src/config/validate'

const base = { baseUrl: 'http://site.test', out: '/out', name: 'p', languages: { en: '' }, defaultLanguage: 'en', drupal: { core: '11.0.0', profile: 'minimal', modules: {} } }
const without = (key: keyof typeof base): Record<string, unknown> => Object.fromEntries(Object.entries(base).filter(([name]) => name !== key))

/** Every schema inside a schema that describes a value, with the path a message gives it. The rules between keys are not values. */
const values = (item: Schema, path = ''): Array<{ item: Schema, path: string }> => [
  { item, path },
  ...Object.entries(item.properties || {}).flatMap(([key, child]) => values(child, path ? `${path}.${key}` : key)),
  ...(item.additionalProperties ? values(item.additionalProperties, `${path}.any`) : []),
  ...(item.items ? values(item.items, `${path}[0]`) : []),
]
/** The keywords of a schema and of every schema inside it. */
const keywords = (item: Schema): string[] => [
  ...Object.keys(item),
  ...[...Object.values(item.properties || {}), item.additionalProperties, item.items, ...(item.allOf || []), ...(item.anyOf || []), ...(item.oneOf || []), item.not]
    .flatMap((child) => child ? keywords(child as Schema) : []),
]
/** The smallest valid value of a schema with every key it lists, so each key is reached. */
const sample = (item: Schema): unknown => {
  if (item.enum) return item.enum[0]
  if (item.anyOf && !item.type) return sample(item.anyOf.at(-1)!)
  if (item.type === 'object') return Object.fromEntries([...Object.entries(item.properties || {}), ...(item.additionalProperties ? [['any', item.additionalProperties] as const] : [])].map(([key, child]) => [key, sample(child)]))
  if (item.type === 'array') return [sample(item.items!)]
  if (item.type === 'number' || item.type === 'integer') return 5
  return item.type === 'boolean' ? true : 'text'
}
/** Every key at once, but for the old names or the new, as a config has one name of a setting. It has a client, or the token that is `given` in its place. */
const full = (olds: boolean, given = false): Record<string, unknown> => {
  const left = new Set<string>(olds ? Object.values(RENAMES) : Object.keys(RENAMES))
  const config = Object.fromEntries(Object.entries(sample(schema) as Record<string, unknown>).filter(([key]) => !left.has(key)))
  if (olds) return config
  const { token, ...client } = config.access as Record<string, unknown>
  return { ...config, access: given ? { level: client.level, token } : client }
}
/** A copy of a value with the one at a path changed. */
const changed = (root: unknown, path: string, change: (holder: Record<string, unknown>, key: string) => void): unknown => {
  const copy = structuredClone(root)
  const keys = path.split(/[.[\]]+/).filter(Boolean)
  const last = keys.pop()!
  change(keys.reduce((holder, key) => holder[key] as Record<string, unknown>, copy as Record<string, unknown>), last)
  return copy
}
/** The full config that has the key a path starts with. */
const holding = (path: string): Record<string, unknown> => full(Object.hasOwn(RENAMES, path.split(/[.[]/)[0]!), path === 'access.token')

describe('the shipped schema and the validator', () => {
  it('use the same keywords, so nothing the schema asks goes unchecked', () => {
    const notes = ['$schema', 'title', 'description', 'deprecated']
    expect(new Set(keywords(schema).filter((keyword) => !notes.includes(keyword)))).toEqual(new Set(KEYWORDS))
  })

  it('accept a config with every key, under its old names and its new', () => {
    expect(validate(full(true), schema)).toEqual([])
    expect(validate(full(false), schema)).toEqual([])
    expect(validate(full(false, true), schema)).toEqual([])
  })

  it('refuse a wrong type at every key the schema has', () => {
    const typed = values(schema).filter(({ path }) => path)
    expect(typed.length).toBeGreaterThan(50)
    for (const { item, path } of typed) {
      // `site` has two types, as an object there is the old name of `stock`. The setting for unpublished content is a word or an object.
      const two: Record<string, string[]> = { site: ['object', 'string'], 'sanitize.unpublished': ['string', 'object'] }
      expect(item.type ?? item.anyOf!.map(({ type }) => type), path).toEqual(two[path] ?? expect.any(String))
      const [wrong, name] = item.type === 'number' || item.type === 'integer' ? ['5', 'a string'] : [5, 'a number']
      const found = validate(changed(holding(path), path, (holder, key) => { holder[key] = wrong }), schema)
      expect(found, path).toEqual([expect.stringMatching(/^`(.+)` must be (an object|a list|a string|a number|a whole number|true or false), not (a number|a string)\.$/)])
      expect(found[0], path).toContain(`not ${name}.`)
      expect(found[0], path).toContain(`\`${path}\` `)
    }
  })

  it('refuse a value outside each list of values', () => {
    const listed = values(schema).filter(({ item }) => item.enum)
    expect(listed.map(({ path }) => path)).toEqual(['drupal.jsonapiDebug', 'access.level', 'sanitize.profile', 'sanitize.acknowledge', 'sanitize.users.keep', 'sanitize.unreferenced', 'sanitize.unreferencedRevisions', 'sanitize.unpublishedWithNodeAccess', 'sanitize.types.any', 'sanitize.fields.any', 'files.mode', 'identities.consumers[0].grants[0]'])
    for (const { item, path } of listed) {
      const wrong = item.type === 'boolean' ? false : 'root'
      expect(validate(changed(holding(path), path, (holder, key) => { holder[key] = wrong }), schema)).toEqual([`\`${path}\` must be ${item.enum!.map((value) => JSON.stringify(value)).join(' or ')}.`])
    }
  })

  it('refuse a number below the least the schema takes', () => {
    const least = values(schema).filter(({ item }) => item.minimum !== undefined)
    expect(least.map(({ path }) => path)).toEqual(['delayMs', 'maxRequests', 'stopAfterErrors', 'stopAfterSlow', 'slowMs', 'timeoutMs'].map((key) => `politeness.${key}`).concat('sanitize.users.named[0]', 'files.maxFileBytes', 'files.maxTotalBytes', 'limits.any.newest', 'limits.any.first'))
    expect(validate({ ...base, politeness: { delayMs: 0 } }, schema)).toEqual([])
    expect(validate({ ...base, politeness: { delayMs: -1 } }, schema)).toEqual(['`politeness.delayMs` must be 0 or more.'])
  })

  it('refuse a delay longer than a timer can wait, which Node would cut to a millisecond', () => {
    const most = values(schema).filter(({ item }) => item.maximum !== undefined)
    expect(most.map(({ path }) => path)).toEqual(['politeness.delayMs'])
    const delayed = (delay: string): unknown => ({ ...base, politeness: JSON.parse(`{"delayMs": ${delay}}`) as unknown })
    expect(validate(delayed('2147483647'), schema)).toEqual([])
    for (const delay of ['2147483648', '1e400']) expect(validate(delayed(delay), schema)).toEqual(['`politeness.delayMs` must be 2147483647 or less.'])
  })

  it('refuse a fraction where a whole number is asked for', () => {
    expect(validate({ ...base, politeness: { maxRequests: 2.5, delayMs: 2.5 } }, schema)).toEqual(['`politeness.maxRequests` must be a whole number, not a fraction.'])
  })

  it('refuse a config without each key the schema requires', () => {
    for (const { item, path } of values(schema)) {
      for (const key of item.required || []) {
        const named = path ? `${path}.${key}` : key
        expect(validate(changed(holding(named), named, (holder, last) => { delete holder[last] }), schema)).toEqual([`\`${named}\` is required.`])
      }
    }
  })

  it('refuse an unknown key in every object that lists its keys', () => {
    for (const { item, path } of values(schema)) {
      if (item.type !== 'object') continue
      const named = path ? `${path}.zzzzzz` : 'zzzzzz'
      const found = validate(changed(holding(named), named, (holder, key) => { holder[key] = 'text' }), schema)
      if (item.additionalProperties === false) expect(found).toEqual([`\`${named}\` is not a known key.`])
      // A map takes any key, and `stock` belongs to the preset's own script.
      else expect(item.additionalProperties || path === 'stock', path).toBeTruthy()
    }
  })

  it('mark exactly the renamed keys as old, beside their new names', () => {
    const known = Object.entries(schema.properties!)
    expect(known.filter(([, item]) => item.deprecated).map(([key]) => key)).toEqual(Object.keys(RENAMES))
    expect(Object.keys(schema.properties!)).toEqual(expect.arrayContaining(Object.values(RENAMES)))
  })

  it('know every key the command reads, and no key it fills in itself', () => {
    // The compiler refuses this list when an option is added to the config's type and not here.
    const read: Record<keyof Config, boolean> = {
      baseUrl: true, out: true, preset: true, languages: true, defaultLanguage: true, drupal: true, origin: true, auth: true,
      skipTypes: true, limits: true, politeness: true, routes: true, identities: true, accountAccess: true, canvasPreview: true, oracleOut: true,
      oracleFile: true, writesFile: true, composerDir: true, patched: true, drush: true, excludeUsers: true, allowProduction: true, allowHttpCredentials: true, hiddenFields: true, sanitize: true, files: true,
      oracle: false, exclude: false, phantomData: false, negotiation: false, log: false, modulesUnknown: false,
    }
    // `$schema` is for an editor and `stock` for the preset's own script.
    const names = [...Object.entries(read).filter(([, isKey]) => isKey).map(([key]) => key), ...Object.values(RENAMES), '$schema', 'stock']
    expect(Object.keys(schema.properties!).sort()).toEqual(names.sort())
  })
})

describe('the presets of this repository', () => {
  const presets = fileURLToPath(new URL('../../../presets', import.meta.url))
  const names = readdirSync(presets).sort()
  const env = { DECOUPLED_DRUPAL_MOCK_BASE_URL: 'http://site.test', DECOUPLED_DRUPAL_MOCK_SITE: '/site', DECOUPLED_DRUPAL_MOCK_CLIENT_SECRET: 'hush' }

  it('are all found', () => {
    expect(names.length).toBeGreaterThanOrEqual(7)
  })

  it.each(names)('%s has a valid config, which reaches the command unchanged', (name) => {
    const text = readFileSync(`${presets}/${name}/build.json`, 'utf8')
    const expanded = JSON.parse(text.replace(/\$\{(\w+)\}/g, (_, variable: keyof typeof env) => env[variable])) as unknown
    expect(readConfig(JSON.parse(text), env)).toEqual({ config: expanded, notices: [expect.stringContaining('`name`'), expect.stringContaining('`access`'), expect.stringContaining('`requests`')] })
  })
})

describe('what a problem says', () => {
  it('names a config that is no object', () => {
    expect(validate([], schema)).toEqual(['The config must be an object, not a list.'])
    expect(validate(null, schema)).toEqual(['The config must be an object, not null.'])
  })

  it.each([['skip_types', 'skipTypes'], ['baseURl', 'baseUrl'], ['accesses', 'access'], ['route', 'routes']])('suggests a known key for %s', (key, known) => {
    const { [known]: _known, ...rest } = base as Record<string, unknown>
    expect(validate({ ...rest, [key]: 'text' }, schema)).toContain(`\`${key}\` is not a known key. Did you mean \`${known}\`?`)
  })

  it('suggests the whole path of a nested key', () => {
    expect(validate({ ...base, identities: { accounts: [{ name: 'ann', role: [] }], consumers: [] } }, schema)).toEqual(['`identities.accounts[0].role` is not a known key. Did you mean `identities.accounts[0].roles`?'])
  })

  it('suggests nothing far off, and no key the config has already', () => {
    expect(validate({ ...base, replay: {}, bounds: {}, names: 'q' }, schema)).toEqual(['replay', 'bounds', 'names'].map((key) => `\`${key}\` is not a known key.`))
  })

  it('knows no key by what every object inherits', () => {
    expect(validate({ ...base, constructor: 'text' }, schema)).toEqual(['`constructor` is not a known key.'])
    expect(validate(Object.assign(Object.create({ out: '/out' }) as object, without('out')), schema)).toEqual(['`out` is required.'])
  })

  it('refuses both names of one setting', () => {
    const client = { tokenUrl: 't', clientId: 'c', clientSecret: 's' }
    expect(validate({ ...base, preset: 'p', auth: client, access: { level: 'administrator', ...client }, oracleFile: 'a', requests: 'a' }, schema)).toEqual([['preset', 'name'], ['auth', 'access'], ['oracleFile', 'requests']]
      .map(([old, name]) => `\`${old}\` and \`${name}\` are two names of one setting. Keep \`${name}\`.`))
  })

  it('takes a token or a client, and never both', () => {
    const level = 'administrator'
    const client = { tokenUrl: 't', clientId: 'c', clientSecret: 's' }
    expect(validate({ ...base, access: { level } }, schema)).toEqual(['tokenUrl', 'clientId', 'clientSecret'].map((key) => `\`access.${key}\` is required.`))
    expect(validate({ ...base, access: { level, clientId: 'c' } }, schema)).toEqual(['`access.tokenUrl` is required.', '`access.clientSecret` is required.'])
    expect(validate({ ...base, access: { level, token: 'hush', ...client, scope: 'x' } }, schema)).toEqual(['tokenUrl', 'clientId', 'clientSecret', 'scope'].map((key) => `\`access.token\` and \`access.${key}\` cannot both be given. A token is used as it is, and the client is for asking for one.`))
    expect(validate({ ...base, auth: { token: 'hush' } }, schema)).toContain('`auth.token` is not a known key.')
  })

  it('asks for the new name when neither is given', () => {
    expect(validate(without('name'), schema)).toEqual(['`name` is required.'])
  })

  it('asks for the languages and for what the site runs when `author` reads it, and not otherwise', () => {
    const { languages: _languages, defaultLanguage: _defaultLanguage, drupal: _drupal, ...bare } = base
    const problems = (config: unknown) => (readConfig(config, {}, AUTHOR_NEEDS) as { problems?: string[] }).problems
    expect(problems(bare)).toEqual(['languages', 'defaultLanguage', 'drupal'].map((key) => `\`${key}\` is required.`))
    expect(problems({ ...base, drupal: { core: '11.5.1', modules: {} } })).toEqual(['`drupal.profile` is required.'])
    const drupal = { profile: 'minimal' }
    expect(problems({ ...base, drupal })).toEqual(['`drupal.core` is required.', '`drupal.modules` is required.'])
    expect(problems({ ...base, drupal, composerDir: '/site' })).toBeUndefined()
    expect(validate(bare, schema)).toEqual([])
  })

  it('refuses an empty composer directory, which has no versions to read', () => {
    expect(validate({ ...base, drupal: { profile: 'minimal' }, composerDir: '' }, schema)).toEqual(['`composerDir` must not be empty.'])
    expect(validate({ ...base, composerDir: '' }, schema)).toEqual(['`composerDir` must not be empty.'])
  })

  it('never prints a value, as it may be a secret', () => {
    const access = { level: 'hush', tokenUrl: 't', clientId: 'c', clientSecret: ['hush'] }
    expect(validate({ ...base, access }, schema).join()).not.toContain('hush')
  })

  it('asks for the address as `site`', () => {
    expect(validate(without('baseUrl'), schema)).toEqual(['`site` is required.'])
  })

  it('says that the address is missing when `site` is the object it used to be', () => {
    expect(validate({ ...without('baseUrl'), site: { core: '11.5.1' } }, schema)).toEqual(['The address of the site is missing. Give it as `site`, a string. An object there is the old name of `stock`.'])
  })
})

describe('the address of the site', () => {
  const env = { SITE_URL: 'http://named.test' }
  const read = (given: Record<string, unknown>) => readConfig({ ...without('baseUrl'), ...given }, env)
  const config = (given: Record<string, unknown> = {}) => ({ ...without('name'), preset: 'p', baseUrl: 'http://named.test', ...given })

  it('is `site`, which may name an environment variable', () => {
    expect(read({ site: '${SITE_URL}' })).toEqual({ config: config(), notices: [] })
  })

  it('may have its old name, which is noticed', () => {
    expect(read({ baseUrl: '${SITE_URL}' })).toEqual({ config: config(), notices: ['`baseUrl` is now `site`. The old name still works.'] })
  })

  it('is refused under both names', () => {
    expect(read({ site: 'http://a.test', baseUrl: 'http://a.test' })).toEqual({ problems: ['`baseUrl` and `site` are two names of one setting. Keep `site`.'] })
  })

  it('leaves the stock site alone, under its new name and its old', () => {
    const stock = { core: '11.5.1' }
    expect(read({ site: '${SITE_URL}', stock })).toEqual({ config: config({ stock }), notices: [] })
    // `site` is taken here, so the config cannot use the new name of `baseUrl` as it is.
    expect(read({ baseUrl: '${SITE_URL}', site: stock })).toEqual({ config: config({ site: stock }), notices: [] })
    expect(read({ baseUrl: '${SITE_URL}', site: stock, stock })).toEqual({ problems: ['`site` and `stock` are two names of one setting. Keep `stock`.'] })
  })
})
