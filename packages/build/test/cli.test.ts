import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Identities } from 'decoupled-drupal-mock'
import { describe, expect, it } from 'vitest'
import { accountScript, consumerScript } from '../src/accounts'
import { main } from '../src/cli'
import type { Io } from '../src/cli'
import type { CrawlOptions } from '../src/crawl'
import { NEGOTIATION_SCRIPT } from '../src/negotiation'
import { DEBUG_SCRIPT } from '../src/site/drush'
import type { DrushSite } from '../src/site/drush'

const base = { baseUrl: 'http://site.test', out: '/out', preset: 'p', languages: { en: '' }, defaultLanguage: 'en', drupal: { core: '11.0.0', profile: 'minimal', modules: {} } }
const site = { bin: '/site/vendor/bin/drush', cwd: '/site' }
const ann = { name: 'ann', password: 'secret', roles: ['editor'] }
const bob = { name: 'bob' }
const app: Identities['consumers'][number] = { clientId: 'app', grants: ['password'], scopes: { editor: 'editor' } }

/** A directory from a map of its files. A value that is not a string is written as JSON. */
const files = (entries: Record<string, unknown>): string => {
  const dir = mkdtempSync(join(tmpdir(), 'cli-'))
  for (const [name, body] of Object.entries(entries)) writeFileSync(join(dir, name), typeof body === 'string' ? body : JSON.stringify(body))
  return dir
}

/** Runs the command on a config, with a drush that answers as told and a crawl that only keeps its options. */
const run = async (config: Record<string, unknown>, { env = {}, debug = 'null', drush }: { env?: Record<string, string>, debug?: string, drush?: (script: string) => string } = {}) => {
  const out: string[] = []
  const err: string[] = []
  const scripts: string[] = []
  const sites: DrushSite[] = []
  const crawled: CrawlOptions[] = []
  const io: Io = {
    stdout: (line) => out.push(line),
    stderr: (line) => err.push(line),
    drush: (named) => {
      sites.push(named)
      return (script) => {
        scripts.push(script)
        if (drush) return drush(script)
        if (script === NEGOTIATION_SCRIPT) return '{"methods":["language-url"],"selected":"site_default"}'
        return script === DEBUG_SCRIPT ? debug : 'ok'
      }
    },
    crawl: async (options) => {
      crawled.push(options)
      options.log?.('en: the index')
      return { preset: options.preset, drupal: options.drupal, files: { a: '1', b: '2' } } as unknown as Awaited<ReturnType<Io['crawl']>>
    },
  }
  const code = await main([join(files({ 'build.json': config }), 'build.json')], env, io).catch((error: Error) => error)
  return { code, out, err, scripts, sites, crawled }
}

describe('the crawl command', () => {
  it('passes the config to the crawl, with its references read from the environment it is given', async () => {
    const { code, out, err, sites, crawled } = await run({ ...base, baseUrl: '${SITE_URL}', skipTypes: ['node--order'] }, { env: { SITE_URL: 'http://named.test' } })
    expect(code).toBe(0)
    expect(crawled).toEqual([{ ...base, baseUrl: 'http://named.test', skipTypes: ['node--order'], log: expect.any(Function) }])
    expect(sites).toEqual([])
    // The crawl's own lines go where the command's do.
    expect(out).toEqual(['`preset` is now `name`. The old name still works.', 'en: the index', 'built p from Drupal 11.0.0: 2 files'])
    expect(err).toEqual([])
  })

  it('reads the oracle without its comments and blank lines, and the write scripts', async () => {
    const writes = [{ name: 'create', steps: [] }]
    const dir = files({ 'oracle.txt': '# Reads\n\n  /jsonapi/node/page  \n@ann /jsonapi\n', 'writes.json': writes })
    const { crawled } = await run({ ...base, oracleFile: join(dir, 'oracle.txt'), writesFile: join(dir, 'writes.json') })
    expect(crawled[0]).toMatchObject({ oracle: ['/jsonapi/node/page', '@ann /jsonapi'], writes })
  })

  it('leaves out the users the config names, and no other resource', async () => {
    const { crawled } = await run({ ...base, excludeUsers: ['builder'] })
    const exclude = crawled[0]!.exclude!
    expect(exclude({ type: 'user--user', id: '1', attributes: { name: 'builder' } })).toBe(true)
    expect(exclude({ type: 'user--user', id: '2', attributes: { name: 'ann' } })).toBe(false)
    expect(exclude({ type: 'node--page', id: '3', attributes: { name: 'builder' } })).toBe(false)
  })

  it('rejects when no config is named, before it prints or crawls anything', async () => {
    const never = (): never => { throw new Error('called') }
    // There is no usage text: Node's own error reaches the terminal and the process exits with 1.
    await expect(main([], {}, { stdout: never, stderr: never, drush: never, crawl: never })).rejects.toMatchObject({ code: 'ERR_INVALID_ARG_TYPE' })
  })
})

describe('a config the command checks', () => {
  const { preset: _preset, ...rest } = base
  const auth = { tokenUrl: 'http://site.test/oauth/token', clientId: 'build', clientSecret: 'hush', scope: 'build' }

  it('stops with 1 at a config with problems, names them all, and asks nothing of the site', async () => {
    const { languages: _languages, ...without } = base
    const { code, out, err, sites, crawled } = await run({ ...without, language: { en: '' }, drush: { ...site, cwd: 5 }, identities: { accounts: [ann], consumers: [] } })
    expect(code).toBe(1)
    expect(err).toEqual([
      expect.stringMatching(/build\.json has 3 problems:$/),
      '  `languages` is required.',
      '  `drush.cwd` must be a string, not a number.',
      '  `language` is not a known key. Did you mean `languages`?',
    ])
    expect(out).toEqual([])
    expect(sites).toEqual([])
    expect(crawled).toEqual([])
  })

  it('counts one problem as one', async () => {
    const { code, err } = await run({ ...base, sanitize: {} })
    expect(code).toBe(1)
    expect(err).toEqual([expect.stringMatching(/build\.json has a problem:$/), '  `sanitize` is not a known key.'])
  })

  it('gives the crawl the same options for the new names as for the old, and only a config with old ones a notice', async () => {
    const oracleFile = join(files({ 'oracle.txt': '/jsonapi\n' }), 'oracle.txt')
    const old = await run({ ...base, auth, oracleFile })
    const renamed = await run({ ...rest, name: 'p', access: { level: 'administrator', ...auth }, requests: oracleFile })
    expect(old.crawled).toEqual([{ ...base, auth, oracleFile, oracle: ['/jsonapi'], log: expect.any(Function) }])
    expect(renamed.crawled).toEqual([{ ...old.crawled[0], log: expect.any(Function) }])
    expect(old.out).toEqual([
      '`preset` is now `name`. The old name still works.',
      '`auth` is now `access`, with `"level": "administrator"`. The old name still works.',
      '`oracleFile` is now `requests`. The old name still works.',
      ...renamed.out,
    ])
    expect(renamed.out).toEqual(['en: the index', 'built p from Drupal 11.0.0: 2 files'])
  })
})

describe('what the command asks drush', () => {
  it('creates the accounts, then the consumers, then reads the negotiation and jsonapi.debug', async () => {
    const { code, scripts, sites, crawled } = await run({ ...base, drush: site, identities: { accounts: [ann, bob], consumers: [app] } }, { debug: 'true' })
    expect(code).toBe(0)
    expect(sites).toEqual([site])
    expect(scripts).toEqual([accountScript(ann), accountScript(bob), consumerScript(app), NEGOTIATION_SCRIPT, DEBUG_SCRIPT])
    expect(crawled[0]).toMatchObject({ negotiation: { interface: ['language-url'] }, drupal: { ...base.drupal, jsonapiDebug: true } })
  })

  it('gives the crawl a reader of what JSON:API refuses every user', async () => {
    const { scripts, crawled } = await run({ ...base, drush: site }, { drush: (script) => script === NEGOTIATION_SCRIPT ? '{"methods":[]}' : script === DEBUG_SCRIPT ? 'null' : '{"id":"main","status":true}' })
    expect(crawled[0]).not.toHaveProperty('negotiation')
    expect(crawled[0]!.drupal).toEqual(base.drupal)
    expect(await crawled[0]!.phantomData!('block--block', '3f0c2a8e-6b1d-4c7e-9a52-1d2e3f4a5b6c')).toEqual({ drupal_internal__id: 'main', status: true })
    expect(scripts).toHaveLength(3)
  })

  it('creates no identities without drush', async () => {
    const identities = { accounts: [ann], consumers: [] }
    const { scripts, crawled } = await run({ ...base, identities })
    expect(scripts).toEqual([])
    expect(crawled[0]).toMatchObject({ identities })
  })

  it('stops at a drush failure with the error drush gave', async () => {
    const failure = new Error('drush php-eval failed:\nno such user')
    const { code, scripts, crawled } = await run({ ...base, drush: site, identities: { accounts: [ann, bob], consumers: [] } }, { drush: () => { throw failure } })
    expect(code).toBe(failure)
    expect(scripts).toHaveLength(1)
    expect(crawled).toEqual([])
  })

  it('stops with 1 on a site that has jsonapi.debug off', async () => {
    const { code, err, crawled } = await run({ ...base, drush: site }, { debug: 'false' })
    expect(code).toBe(1)
    expect(err).toEqual(['The site has jsonapi.debug off, so JSON:API names nothing it omits. Set it to true in the site\'s services.yml, rebuild its caches, and build again.'])
    expect(crawled).toEqual([])
  })
})

describe('what the command reads from composer', () => {
  const lock = { packages: [{ name: 'drupal/core-recommended', version: '11.4.6' }, { name: 'drupal/token', version: '1.15.0' }] }

  it('states the versions the lock file has, in place of the config\'s', async () => {
    const { out, crawled } = await run({ ...base, composerDir: files({ 'composer.lock': lock, 'composer.json': {} }) })
    expect(crawled[0]!.drupal).toEqual({ core: '11.4.6', profile: 'minimal', modules: { token: '1.15.0' } })
    expect(out.at(-1)).toBe('built p from Drupal 11.4.6: 2 files')
  })

  it('names the patches when the config says the site is patched', async () => {
    const { crawled } = await run({ ...base, patched: true, composerDir: files({ 'composer.lock': lock, 'composer.json': { extra: { patches: { 'drupal/token': { 'A fix': 'https://example.com/fix.patch' } } } } }) })
    expect(crawled[0]!.drupal.patches).toEqual({ token: ['A fix'] })
  })

  it('stops with 1 when the config is patched and names no composer directory, and asks nothing of the site', async () => {
    // With drush and identities, as those would change the site before the crawl is called.
    const { code, err, scripts, sites, crawled } = await run({ ...base, patched: true, drush: site, identities: { accounts: [ann], consumers: [app] } })
    expect(code).toBe(1)
    expect(err).toEqual(['`patched` reads the patches from composer: set `composerDir` too.'])
    expect(scripts).toEqual([])
    expect(sites).toEqual([])
    expect(crawled).toEqual([])
  })

  it('stops with 1 when the lock file has no core', async () => {
    const composerDir = files({ 'composer.lock': { packages: [] }, 'composer.json': {} })
    const { code, err, crawled } = await run({ ...base, composerDir })
    expect(code).toBe(1)
    expect(err).toEqual([`${composerDir}/composer.lock names no drupal/core: the build will not state the core version by hand.`])
    expect(crawled).toEqual([])
  })
})
