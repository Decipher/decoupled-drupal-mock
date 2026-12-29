import { createHash } from 'node:crypto'
import { mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Identities } from 'decoupled-drupal-mock'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { accountScript, consumerScript } from '../src/accounts'
import { SANITIZED, USAGE } from '../src/args'
import { main } from '../src/cli'
import type { Io } from '../src/cli'
import { WRITES } from '../src/commands/author'
import type { CrawlOptions } from '../src/crawl'
import { NEGOTIATION_SCRIPT } from '../src/negotiation'
import { DEBUG_SCRIPT } from '../src/site/drush'
import { ReadOnlyError, SiteError, TokenRefusedError } from '../src/site/errors'
import type { DrushSite } from '../src/site/drush'
import { closeServers, lines, serve } from './serve'
import type { Answer } from './serve'

afterEach(closeServers)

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
const run = async (config: unknown, { env = {}, debug = 'null', drush, words = (path) => [path], crawl, sleep }: { env?: Record<string, string>, debug?: string, drush?: (script: string) => string, words?: (path: string) => string[], crawl?: Io['crawl'], sleep?: Io['sleep'] } = {}) => {
  const out: string[] = []
  const err: string[] = []
  const scripts: string[] = []
  const sites: DrushSite[] = []
  const crawled: CrawlOptions[] = []
  const io: Io = {
    sleep,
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
    crawl: async (options, setup) => {
      crawled.push(options)
      if (crawl) return crawl(options, setup)
      options.log?.('en: the index')
      return { preset: options.preset, drupal: options.drupal, files: { a: '1', b: '2' } } as unknown as Awaited<ReturnType<Io['crawl']>>
    },
  }
  const code = await main(words(join(files({ 'build.json': config }), 'build.json')), env, io)
  return { code, out, err, scripts, sites, crawled }
}

describe('the crawl command', () => {
  it('passes the config to the crawl, with its references read from the environment it is given', async () => {
    const { code, out, err, sites, crawled } = await run({ ...base, baseUrl: '${SITE_URL}', skipTypes: ['node--order'] }, { env: { SITE_URL: 'http://named.test' } })
    expect(code).toBe(0)
    expect(crawled).toEqual([{ ...base, baseUrl: 'http://named.test', skipTypes: ['node--order'], log: expect.any(Function) }])
    expect(sites).toEqual([])
    // The crawl's own lines go where the command's do.
    expect(out).toEqual(['`preset` is now `name`. The old name still works.', '`baseUrl` is now `site`. The old name still works.', WRITES, 'en: the index', 'recorded p from Drupal 11.0.0: 2 files'])
    expect(err).toEqual([])
  })

  it('reads the oracle without its comments and blank lines, and the write scripts', async () => {
    const writes = [{ name: 'create', steps: [] }]
    const dir = files({ 'oracle.txt': '# Reads\n\n  /jsonapi/node/page  \n@ann /jsonapi\n', 'writes.json': writes })
    const { crawled } = await run({ ...base, identities: { accounts: [ann], consumers: [] }, oracleFile: join(dir, 'oracle.txt'), writesFile: join(dir, 'writes.json') })
    expect(crawled[0]).toMatchObject({ oracle: ['/jsonapi/node/page', '@ann /jsonapi'], writes })
  })

  it('leaves out the users the config names, and no other resource', async () => {
    const { crawled } = await run({ ...base, excludeUsers: ['builder'] })
    const exclude = crawled[0]!.exclude!
    expect(exclude({ type: 'user--user', id: '1', attributes: { name: 'builder' } })).toBe(true)
    expect(exclude({ type: 'user--user', id: '2', attributes: { name: 'ann' } })).toBe(false)
    expect(exclude({ type: 'node--page', id: '3', attributes: { name: 'builder' } })).toBe(false)
  })
})

describe('the command line', () => {
  /** Runs a command line that must not reach a config, a drush or a crawl. */
  const ask = async (...argv: string[]) => {
    const out: string[] = []
    const err: string[] = []
    const never = (): never => { throw new Error('called') }
    return { code: await main(argv, {}, { stdout: (line) => out.push(line), stderr: (line) => err.push(line), drush: never, crawl: never }), out, err }
  }

  /** The last line of what somebody asks the tool about itself. */
  const AI_USE = 'Built by a human using an AI assistant: https://github.com/Decipher/decoupled-drupal-mock/blob/1.0.x/docs/ai-use.md'
  const COMMANDS = ['init', 'record', 'check', 'diff', 'verify', 'pack', 'author', 'setup', 'teardown']

  it.each([['--help'], ['author', 'none.json', '--help'], ...COMMANDS.map((command) => [command, '--help'])])('prints the usage and the page on AI use, and exits 0, for %s %s', async (...argv) => {
    expect(await ask(...argv)).toEqual({ code: 0, out: [USAGE, `\n${AI_USE}`], err: [] })
  })

  // The `--version` of `pack` is that of the package it writes.
  it.each([['--version'], ...COMMANDS.filter((command) => command !== 'pack').map((command) => [command, '--version'])])('prints the version of the package and the page on AI use for %s %s', async (...argv) => {
    const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }
    expect(await ask(...argv)).toEqual({ code: 0, out: [version, AI_USE], err: [] })
  })

  it('names that page nowhere else', async () => {
    for (const argv of [[], ['--fast'], ['record', 'none.json']]) expect((await ask(...argv)).err.join('\n')).not.toContain('AI assistant')
    const { code, out, err } = await run(base)
    expect(code).toBe(0)
    expect([...out, ...err].join('\n')).not.toContain('AI assistant')
  })

  it.each([
    [[], 'No command was given.'],
    [['--fast'], 'Unknown option --fast.'],
    [['crawl'], 'Unknown command crawl.'],
    [['crawl', 'a.json'], 'Unknown command crawl.'],
    [['record', 'a.json', '--fast'], '`record` does not take the option --fast.'],
    [['record', '--token=hush'], '`record` does not take the option --token.'],
    [['author', 'a.json', '--allow-production-writes=false'], 'The option --allow-production-writes takes no value.'],
    [['a.json', '--allow-production-writes='], 'The option --allow-production-writes takes no value.'],
    [['a.json', '--allow-production-writes=hush', '--allow-production-writes'], 'The option --allow-production-writes takes no value.'],
    [['--help=no'], 'The option --help takes no value.'],
    [['record', '--version=hush'], 'The option --version takes no value.'],
    [['author'], '`author` needs a config.'],
    [['init', '--plan'], '`init` does not take the option --plan.'],
    [['init', 'a', 'b'], '`init` takes one config, and 2 were given.'],
    [['check'], '`check` needs a snapshot.'],
    [['check', 'a', 'b'], '`check` takes one snapshot, and 2 were given.'],
    [['check', 'a', '--plan'], '`check` does not take the option --plan.'],
    [['author', 'a.json', 'b.json'], '`author` takes one config, and 2 were given.'],
    [['a.json', 'b.json'], '`author` takes one config, and 2 were given.'],
  ])('prints the usage and exits 1 for %j', async (argv, message) => {
    expect(await ask(...argv)).toEqual({ code: 1, out: [], err: [message, `\n${USAGE}`] })
  })

  it('runs `author` with a config and no command, as the presets are recorded', async () => {
    const bare = await run(base)
    const named = await run(base, { words: (path) => ['author', path] })
    expect(bare.code).toBe(0)
    expect(bare.crawled).toHaveLength(1)
    expect(named.out).toEqual(bare.out)
  })

  it('takes a file without an extension for a config', async () => {
    expect(await ask(files({}))).toMatchObject({ code: 1, err: [expect.stringContaining('EISDIR')] })
  })

  it('reads snapshot.config.json when `record` is given no config', async () => {
    expect(await ask('record')).toMatchObject({ code: 1, err: [expect.stringMatching(/^ENOENT.*snapshot\.config\.json/)] })
  })
})

describe('a site that may be production', () => {
  const baseUrl = 'https://www.example.org'
  const client = { tokenUrl: 'https://www.example.org/oauth/token', clientId: 'build', clientSecret: 'hush' }
  afterEach(() => { vi.restoreAllMocks() })

  /** Runs `record` with a network that refuses every request, and keeps what was asked and each wait. */
  const record = async (config: Record<string, unknown>) => {
    const asked: string[] = []
    const waits: number[] = []
    vi.spyOn(globalThis, 'fetch').mockImplementation((url, init) => {
      asked.push(`${init?.method ?? 'GET'} ${String(url)}`)
      return asked.length > 2 ? Promise.reject(new Error('refused')) : Promise.resolve(new Response('{"links":{}}', { headers: { 'content-type': 'application/json', 'cache-control': 'public' } }))
    })
    const result = await run({ ...base, out: join(files({}), 'dump'), baseUrl, ...config }, { words: (path) => ['record', path], sleep: async (ms) => { waits.push(ms) } })
    return { ...result, asked, waits }
  }

  it('is refused by `author` before it writes, whatever the config says', async () => {
    const { code, out, err, sites, crawled } = await run({ ...base, baseUrl, allowProduction: true, drush: site, identities: { accounts: [ann], consumers: [] } })
    expect(code).toBe(4)
    expect(err).toEqual([expect.stringMatching(/The site at `site` may be production.*reads only the host name, and can be wrong.*--allow-production-writes on the command line/)])
    expect(out).not.toContain(WRITES)
    expect([sites, crawled]).toEqual([[], []])
  })

  it('is written to when the command line allows it, with the command\'s name or without', async () => {
    for (const words of [(path: string) => ['author', path, '--allow-production-writes'], (path: string) => [path, '--allow-production-writes']]) {
      const { code, crawled } = await run({ ...base, baseUrl }, { words })
      expect(code).toBe(0)
      expect(crawled).toHaveLength(1)
    }
  })

  it('is no concern of an option `record` does not take', async () => {
    expect((await run(base, { words: (path) => ['record', path, '--allow-production-writes'] })).err[0]).toBe('`record` does not take the option --allow-production-writes.')
  })

  it('is refused to an administrator before a token is asked for, unless the config allows it', async () => {
    const refused = await record({ auth: client })
    expect(refused).toMatchObject({ code: 4, asked: [], err: [expect.stringMatching(/may be production.*reads only the host name, and can be wrong.*`"allowProduction": true`/)] })
    expect(await record({ auth: client, allowProduction: false })).toMatchObject({ code: 4, asked: [] })
    const allowed = await record({ auth: client, allowProduction: true })
    expect(allowed.asked[0]).toBe(`POST ${client.tokenUrl}`)
    expect(allowed.err[0]).toMatch(/may be production.*250 ms.*can be wrong/)
  })

  it('is read as a visitor with a warning and a delay, which the config can change', async () => {
    const warned = await record({})
    expect(warned.err[0]).toMatch(/may be production.*250 ms.*can be wrong/)
    expect(warned.waits).toEqual([250, 250])
    expect((await record({ politeness: { delayMs: 900 } })).waits).toEqual([900, 900])
    expect((await record({ politeness: { delayMs: 0 } })).waits).toEqual([])
  })

  it('is not a copy, which is read without a warning or a delay', async () => {
    const { err, waits } = await record({ baseUrl: 'https://staging.example.org' })
    expect(err.join()).not.toMatch(/may be production/)
    expect(waits).toEqual([])
  })
})

describe('a credential on an address without encryption', () => {
  const http = 'http://staging.example.org'
  const client = (origin: string) => ({ tokenUrl: `${origin}/oauth/token`, clientId: 'build', clientSecret: 'hush' })
  const refusal = (key: string, what: string) => `\`${key}\` is an http:// address, and ${what} would be sent there without encryption. Use https://, or set \`"allowHttpCredentials": true\` in the config to send it all the same.`
  afterEach(() => { vi.restoreAllMocks() })

  /** Runs a command with a network that answers nothing, and keeps what was asked. */
  const ask = async (command: 'record' | 'author', config: Record<string, unknown>) => {
    const asked: string[] = []
    vi.spyOn(globalThis, 'fetch').mockImplementation((url, init) => {
      asked.push(`${init?.method ?? 'GET'} ${String(url)}`)
      return Promise.reject(new Error('refused'))
    })
    return { ...await run({ ...base, out: join(files({}), 'dump'), ...config }, { words: (path) => [command, path] }), asked }
  }

  it.each([
    ['a client', { baseUrl: http, auth: client(http) }, refusal('site', 'the token')],
    ['a token', { baseUrl: http, preset: undefined, name: 'p', access: { level: 'administrator', token: 'hush' } }, refusal('site', 'the token')],
    ['a client whose token URL is another', { baseUrl: 'https://staging.example.org', auth: client(http) }, refusal('access.tokenUrl', 'the client secret')],
  ])('is refused to %s before any request, and is not printed', async (_, config, message) => {
    for (const command of ['record', 'author'] as const) {
      const { code, err, asked, crawled } = await ask(command, config)
      expect({ code, err, asked, crawled }).toEqual({ code: 1, err: [message], asked: [], crawled: [] })
    }
  })

  it('is refused for the accounts and consumers of `author` too, before drush runs', async () => {
    const { code, err, sites } = await ask('author', { baseUrl: http, drush: site, identities: { accounts: [ann], consumers: [] } })
    expect({ code, err, sites }).toEqual({ code: 1, err: [refusal('site', 'what signs in the accounts of `identities`')], sites: [] })
  })

  it('is sent when the config allows it, over https, and on the operator\'s own network', async () => {
    const asked = async (origin: string, more = {}) => (await ask('record', { baseUrl: origin, auth: client(origin), ...more })).asked
    expect(await asked(http, { allowHttpCredentials: true })).toEqual([`POST ${http}/oauth/token`])
    expect((await ask('record', { baseUrl: http, auth: client(http), allowHttpCredentials: false })).code).toBe(1)
    for (const origin of ['https://staging.example.org', 'http://127.0.0.1:8080', 'http://site.test', 'http://drupal.ddev.site']) expect(await asked(origin)).toEqual([`POST ${origin}/oauth/token`])
  })

  it('is not at stake for a visitor, who sends none', async () => {
    expect((await ask('record', { baseUrl: http })).asked).toEqual([`GET ${http}/jsonapi`])
  })
})

describe('the exit codes', () => {
  /** Runs `author` with a crawl that fails. */
  const failing = (failure: unknown) => run(base, { crawl: () => Promise.reject(failure) })

  it.each([
    [2, new SiteError('GET /jsonapi: fetch failed')],
    [2, new TokenRefusedError('GET /jsonapi', 'Check it.')],
    [4, new ReadOnlyError('DELETE /jsonapi/node/page/1 was refused before it was sent.')],
  ])('exit %i and print the message of %s', async (code, failure) => {
    expect(await failing(failure)).toMatchObject({ code, err: [failure.message] })
  })

  it('exit 2 for an answer that is no JSON, and leave out what Node quotes of it', async () => {
    const failure = await Promise.resolve('{"access_token": hush}').then(JSON.parse).catch((err: unknown) => err)
    expect(String(failure)).toContain('hush')
    const { code, err } = await failing(failure)
    expect(code).toBe(2)
    expect(err.join()).not.toContain('hush')
  })

  it('exit 70 with the stack for an error nobody expected', async () => {
    const { code, err } = await failing(new TypeError('x is not a function'))
    expect(code).toBe(70)
    expect(err.join('\n')).toMatch(/^This is a bug in the tool, please report it\.\nTypeError: x is not a function\n\s+at /)
    expect(await failing('text')).toMatchObject({ code: 70, err: ['This is a bug in the tool, please report it.', 'text'] })
  })

  it('exit 1 for a config that is not there or is not JSON, and leave out its text', async () => {
    expect(await run(base, { words: () => ['none.json'] })).toMatchObject({ code: 1, err: [expect.stringContaining('ENOENT')] })
    const broken = await run('{"clientSecret": hush}')
    expect(broken).toMatchObject({ code: 1, err: [expect.stringMatching(/build\.json is not valid JSON/)] })
    expect(broken.err.join()).not.toContain('hush')
    expect((await run('{"a": 1 "b"}')).err).toEqual([expect.stringMatching(/build\.json is not valid JSON \(line 1 column 9\)\.$/)])
  })

  it('exit 1 for a reference the environment does not have', async () => {
    expect(await run({ ...base, baseUrl: '${SITE_URL}' })).toMatchObject({ code: 1, err: ['The config reads SITE_URL from the environment: set it.'] })
  })
})

describe('the record command', () => {
  const record = (config: unknown) => run(config, { words: (path) => ['record', path] })
  const { preset, baseUrl: site, ...unnamed } = base
  const rest = { ...unnamed, site }

  it.each([
    ['identities', { accounts: [ann], consumers: [] }],
    ['writesFile', 'writes.json'],
    ['canvasPreview', { account: 'ann' }],
    ['drush', site],
    ['accountAccess', ['ann']],
  ])('refuses a config with `%s`, and names the command that takes it', async (key, value) => {
    const { code, out, err, crawled, sites } = await record({ ...base, [key]: value })
    expect(code).toBe(1)
    expect(err).toEqual([`The config has \`${key}\`, which is for signing accounts in, running drush or writing to the site. The \`author\` command does that. \`record\` only reads the site.`])
    expect(out).toEqual([SANITIZED])
    expect([crawled, sites]).toEqual([[], []])
  })

  it('names every such key of a preset, whose references the environment need not have', async () => {
    const umami = readFileSync(new URL('../../../presets/umami/build.json', import.meta.url), 'utf8')
    const { code, err } = await record(umami)
    expect(code).toBe(1)
    expect(err).toEqual([expect.stringMatching(/`identities`, `writesFile`, `drush`, which are .*`author`/)])
  })

  it('refuses a request that asks as an account before it asks the site anything', async () => {
    const requests = join(files({ 'requests.txt': '/jsonapi\n@ann /jsonapi\n' }), 'requests.txt')
    expect(await record({ ...rest, name: preset, requests })).toMatchObject({ code: 1, err: [expect.stringContaining('asks as ann')] })
  })

  it('says what is lost when the config turns the probe of hidden fields off', async () => {
    const { out } = await record({ ...rest, name: preset, out: files({}), site: 'http://127.0.0.1:1', hiddenFields: false })
    expect(out[1]).toMatch(/^With `hiddenFields` off, .*will say such a field does not exist/)
  })

  it('exits 2 at a site that does not answer, and says which request failed', async () => {
    const out = files({})
    expect(await record({ ...rest, name: preset, out, site: 'http://127.0.0.1:1' })).toMatchObject({
      code: 2,
      err: [expect.stringMatching(/^GET \/jsonapi: /)],
      out: [SANITIZED, 'Requests sent:', '      1  GET     /jsonapi', 'Requests in all: 1. Answers: no answer 1.', expect.stringMatching(/^ {2}Time: /), '  Size: 0 B in all, largest 0 B (GET /jsonapi), once decompressed', '  Waits: 0 between requests (0.0 s), 0 to send one again (0.0 s)', 'GET and HEAD requests: 1. Token requests: 0.'],
    })
  })

  describe('as an administrator', () => {
    const page = (id: string, title: string) => ({ type: 'node--page', id, attributes: { title } })
    /** Runs `record` against a site with two pages, of which a visitor reads some. */
    const administer = async (access: (base: string) => Record<string, unknown>, { visitor = 2, refuse, grant = { body: { access_token: 'granted' } } }: { visitor?: number, refuse?: Answer, grant?: Answer } = {}) => {
      const { base: baseUrl, seen } = await serve(({ url, headers }) => {
        if (url.startsWith('/oauth/token')) return grant
        if (headers.authorization && refuse) return refuse
        if (url === '/jsonapi') return { body: { links: { 'node--page': { href: '/jsonapi/node/page' } } } }
        if (url.startsWith('/jsonapi/node/page?')) return { body: { data: [page('a', 'A'), page('b', 'B')].slice(0, headers.authorization ? 2 : visitor) } }
        return undefined
      })
      const result = await record({ ...rest, name: preset, out: join(files({}), 'dump'), site: baseUrl, access: { level: 'administrator', ...access(baseUrl) } })
      expect([...result.out, ...result.err].join('\n')).not.toMatch(/hush|granted/)
      return { ...result, seen: lines(seen) }
    }
    const client = (baseUrl: string) => ({ tokenUrl: `${baseUrl}/oauth/token`, clientId: 'build', clientSecret: 'hush' })
    const token = () => ({ token: 'hush' })
    const added = expect.stringMatching(/^The administrator read added nothing/)

    it('says when the token read no more than a visitor', async () => {
      const same = await administer(token)
      expect(same.code).toBe(0)
      expect(same.out).toContainEqual(added)
      const more = await administer(token, { visitor: 1 })
      expect(more.code).toBe(0)
      expect(more.out).not.toContainEqual(added)
    })

    it('exits 2 with what Simple OAuth answered when it refuses the client, and reads nothing', async () => {
      const { code, err, seen } = await administer(client, { grant: { status: 401, body: { error: 'invalid_client', error_description: 'Client authentication failed' } } })
      expect({ code, err, seen }).toEqual({ code: 2, err: ['The token request failed: Client authentication failed.'], seen: ['POST /oauth/token'] })
    })

    it.each([
      ['a page', { headers: { 'content-type': 'text/html' }, body: '<html>hush</html>' }],
      ['JSON that breaks off', { headers: { 'content-type': 'application/json' }, body: '{"access_token": "hush' }],
      ['null', { headers: { 'content-type': 'application/json' }, body: 'null' }],
    ])('exits 2 when the token URL answers %s, and names the URL without its query or the answer', async (_, grant) => {
      const { code, err, seen } = await administer((baseUrl) => ({ ...client(baseUrl), tokenUrl: `${baseUrl}/oauth/token?key=hush` }), { grant })
      expect({ code, seen }).toEqual({ code: 2, seen: ['POST /oauth/token?key=hush'] })
      expect(err).toEqual([expect.stringMatching(/^The token request failed: http:\/\/127\.0\.0\.1:\d+\/oauth\/token answered 200 with no JSON object\. Check that it is the site's token URL\.$/)])
    })

    it('exits 2 with the reason of a site that refuses a given token, before it reads content', async () => {
      const refuse = { status: 401, headers: { 'www-authenticate': 'Bearer realm="OAuth", error="access_denied", error_description="The JWT string must have two dots"' } }
      const { code, err, seen } = await administer(token, { refuse })
      expect(code).toBe(2)
      expect(err).toEqual([expect.stringMatching(/^GET \/jsonapi answered 401 with the recording's token\. .*cannot renew it.*The site said: The JWT string must have two dots$/)])
      expect(seen).toEqual(['GET /jsonapi', 'GET /jsonapi'])
    })

    it('exits 2 for an index the token may not read, with a reason where there is one', async () => {
      const said = await administer(token, { refuse: { status: 403, body: { errors: [{ detail: 'No access.' }] } } })
      expect(said).toMatchObject({ code: 2, err: ['GET /jsonapi answered 403 with the recording\'s token. The site said: No access.'] })
      expect(await administer(token, { refuse: { status: 401 } })).toMatchObject({ code: 2, err: [expect.stringMatching(/record again\.$/)] })
      expect(await administer(token, { refuse: { status: 404, body: {} } })).toMatchObject({ code: 2, err: ['GET /jsonapi answered 404 with the recording\'s token.'] })
    })

    it.each([
      [{ site: 'staging.example.org' }, '`site` must be a full address, such as https://staging.example.org.'],
      [{ site: 'ftp://hush.test' }, '`site` must be a full address, such as https://staging.example.org.'],
      [{ site: 'https://me:hush@site.test' }, '`site` holds a user name or a password, which this tool cannot send. Take them out of the address.'],
      [{ access: { level: 'administrator', ...client('hush') } }, '`access.tokenUrl` must be a full address, such as https://staging.example.org.'],
      [{ access: { level: 'administrator', token: 'hush\nhush' } }, '`access.token` holds a space, a line break or another character no token has.'],
    ])('exits 1 for a value no request can be made of, and does not print it: %#', async (values, message) => {
      expect(await record({ ...rest, name: preset, ...values })).toMatchObject({ code: 1, err: [message] })
    })
  })

  describe('that fails over an earlier snapshot', () => {
    const list = (links: Record<string, unknown>) => ({ body: { links } })
    const page = { type: 'node--page', id: 'a', attributes: { drupal_internal__nid: 1 } }
    const image = { type: 'file--file', id: 'f', attributes: { uri: { url: '/sites/default/files/a.png' } } }
    /** Every file below a folder, by its path, with its hash and the time it was changed. */
    const sums = (dir: string) => Object.fromEntries((readdirSync(dir, { recursive: true }) as string[]).sort().map((path) => [path, statSync(join(dir, path))] as const).filter(([, stat]) => stat.isFile()).map(([path, stat]) => [path, [createHash('sha256').update(readFileSync(join(dir, path))).digest('hex'), stat.mtimeMs]]))

    /** Records a site, then again with some of its answers changed. The token is asked for by its secret. */
    const twice = async (broken: Record<string, Answer>, secret = 'right') => {
      let second = false
      const { base: baseUrl } = await serve(({ url, body }) => {
        const [path = ''] = url.split('?')
        if (second && broken[path]) return broken[path]
        if (path === '/oauth/token') return body.includes('client_secret=right') ? { body: { access_token: 'granted' } } : { status: 401, body: { error: 'invalid_client' } }
        if (path === '/jsonapi') return list({ 'node--page': { href: '/jsonapi/node/page' }, 'file--file': { href: '/jsonapi/file/file' } })
        if (path === '/jsonapi/node/page') return { body: { data: [page] } }
        if (path === '/jsonapi/file/file') return { body: { data: [image] } }
        return path === '/sites/default/files/a.png' ? { headers: { 'content-type': 'image/png' }, body: 'image' } : undefined
      })
      const dir = files({ 'requests.txt': '/jsonapi/node/page\n' })
      const config = (clientSecret: string) => ({ ...rest, name: preset, out: join(dir, 'dump'), site: baseUrl, requests: join(dir, 'requests.txt'), access: { level: 'administrator', tokenUrl: `${baseUrl}/oauth/token`, clientId: 'build', clientSecret } })
      const first = await record(config('right'))
      expect(first.code, first.err.join()).toBe(0)
      const before = sums(dir)
      expect(Object.keys(before)).toEqual(expect.arrayContaining(['dump/manifest.json', expect.stringMatching(/^dump\/files\/\w+\.png$/) as string, 'dump.oracle/reads.json.gz']))
      second = true
      const result = await record(config(secret))
      expect(sums(dir)).toEqual(before)
      expect(readdirSync(dir).sort()).toEqual(['dump', 'dump.oracle', 'dump.report', 'requests.txt'])
      return result
    }

    it('leaves it as it was when the token is refused', async () => {
      expect(await twice({}, 'wrong')).toMatchObject({ code: 2, err: ['The token request failed: invalid_client.'] })
    })

    it.each<[string, Record<string, Answer>]>([
      ['the index', { '/jsonapi': { status: 500, body: {} } }],
      ['a collection half way', { '/jsonapi/file/file': { headers: { 'content-type': 'application/json' }, body: '{' } }],
      ['the last file', { '/sites/default/files/a.png': { status: 429, headers: { 'retry-after': '900' }, body: '' } }],
    ])('leaves it as it was when the site fails at %s', async (_, broken) => {
      expect((await twice(broken)).code).toBe(2)
    })

    it('leaves it as it was when the tool has a bug', async () => {
      const { code } = await twice({ '/jsonapi/node/page': { body: { data: [null] } } })
      expect(code).toBe(70)
    })
  })

  const src = fileURLToPath(new URL('../src', import.meta.url))
  /** Every module a command loads, itself or through another. A type is not loaded. The modules here name each other as `.ts`. */
  const reachedBy = (command: string, types = true): string[] => {
    const reached = new Set<string>()
    const follow = (file: string): void => {
      if (reached.has(file)) return
      reached.add(file)
      for (const [, isType, next] of readFileSync(file, 'utf8').matchAll(/^(?:import|export)\b( type\b)?.*? from '(\.[^']+\.ts)'/gm)) if (types || !isType) follow(resolve(dirname(file), next!))
    }
    follow(join(src, command))
    return [...reached].map((file) => file.slice(src.length + 1))
  }

  it('is not what `check` runs, which reaches nothing that sends a request, starts a process or writes a file', () => {
    const names = reachedBy('commands/check.ts', false)
    expect(names).toContain('sanitize/shapes.ts')
    expect(names.filter((name) => /^(site|record|write|authoring)\//.test(name))).toEqual(['site/errors.ts'])
  })

  it.each(['diff', 'verify'])('is not what `%s` runs either, which only reads files', (command) => {
    const names = reachedBy(`commands/${command}.ts`, false)
    expect(names).toContain('compare/folder.ts')
    expect(names.filter((name) => /^(site|record|write|authoring|overlay)\b/.test(name))).toEqual(['site/errors.ts'])
  })

  it('is not what `pack` runs either, which writes the folder of a package and nothing else', () => {
    const names = reachedBy('commands/pack.ts', false)
    expect(names).toContain('pack/contents.ts')
    expect(names.filter((name) => /^(site|record|write|authoring|overlay|crawl)\b/.test(name)).sort()).toEqual(['site/errors.ts', 'write/package.ts', 'write/partial.ts', 'write/replace.ts'])
  })

  it.each(['record', 'init'])('reaches from `%s` no module that signs in, writes to the site or runs drush', (command) => {
    const names = reachedBy(`commands/${command}.ts`)
    expect(names).toEqual(expect.arrayContaining(['site/client.ts', 'record/index.ts', 'config/index.ts']))
    const banned = ['cli.ts', 'crawl.ts', 'commands/author.ts', 'commands/setup.ts', 'commands/setup-shared.ts', 'commands/teardown.ts', 'site/drush.ts', ...readdirSync(join(src, 'authoring')).map((file) => `authoring/${file}`)]
    expect(names.filter((name) => banned.includes(name))).toEqual([])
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
    const { code, err } = await run({ ...base, mask: {} })
    expect(code).toBe(1)
    expect(err).toEqual([expect.stringMatching(/build\.json has a problem:$/), '  `mask` is not a known key.'])
  })

  it('gives the crawl the same options for the new names as for the old, and only a config with old ones a notice', async () => {
    const oracleFile = join(files({ 'oracle.txt': '/jsonapi\n' }), 'oracle.txt')
    const old = await run({ ...base, auth, oracleFile })
    const { baseUrl: address, ...unnamed } = rest
    const renamed = await run({ ...unnamed, site: address, name: 'p', access: { level: 'administrator', ...auth }, requests: oracleFile })
    expect(old.crawled).toEqual([{ ...base, auth, oracleFile, oracle: ['/jsonapi'], log: expect.any(Function) }])
    expect(renamed.crawled).toEqual([{ ...old.crawled[0], log: expect.any(Function) }])
    expect(old.out).toEqual([
      '`preset` is now `name`. The old name still works.',
      '`auth` is now `access`, with `"level": "administrator"`. The old name still works.',
      '`oracleFile` is now `requests`. The old name still works.',
      '`baseUrl` is now `site`. The old name still works.',
      ...renamed.out,
    ])
    expect(renamed.out).toEqual([WRITES, 'en: the index', 'recorded p from Drupal 11.0.0: 2 files'])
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

  it.each([
    ['an account to read as has no password', { accountAccess: ['bob'], auth: { tokenUrl: 'http://site.test/oauth/token', clientId: 'build', clientSecret: 'hush' } }, 'accountAccess names bob, which has no password in identities.'],
    ['there is no administrator to hold an account against', { accountAccess: ['ann'] }, 'accountAccess names ann, and a recording without `access` has no administrator\'s reading to hold an account\'s against.'],
    ['the account that previews has no password', { canvasPreview: { account: 'bob' } }, 'canvasPreview names bob, which has no password in identities.'],
    ['a request asks as an account without one', { oracleFile: join(files({ 'oracle.txt': '@bob /jsonapi\n' }), 'oracle.txt') }, 'The requests file asks as bob, which has no password in identities.'],
  ])('creates nothing when %s', async (_, more, message) => {
    const { code, out, err, scripts, crawled } = await run({ ...base, drush: site, identities: { accounts: [ann, bob], consumers: [app] }, ...more })
    expect({ code, err, scripts, crawled }).toEqual({ code: 1, err: [message], scripts: [], crawled: [] })
    expect(out).not.toContain(WRITES)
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
    const failure = new SiteError('drush failed while creating the account ann (exit status 1).\nno such user')
    const { code, err, scripts, crawled } = await run({ ...base, drush: site, identities: { accounts: [ann, bob], consumers: [] } }, { drush: () => { throw failure } })
    expect(code).toBe(2)
    expect(err).toEqual(['drush failed while creating the account ann (exit status 1).', 'no such user'])
    expect(scripts).toHaveLength(1)
    expect(crawled).toEqual([])
  })

  it('stops with 1 on a site that has jsonapi.debug off', async () => {
    const { code, err, crawled } = await run({ ...base, drush: site }, { debug: 'false' })
    expect(code).toBe(1)
    expect(err).toEqual(['The site has jsonapi.debug off, so JSON:API names nothing it omits. Set it to true in the site\'s services.yml, rebuild its caches, and record again.'])
    expect(crawled).toEqual([])
  })
})

describe('what the command reads from composer', () => {
  const lock = { packages: [{ name: 'drupal/core-recommended', version: '11.4.6' }, { name: 'drupal/token', version: '1.15.0' }] }

  it('states the versions the lock file has, in place of the config\'s', async () => {
    const { out, crawled } = await run({ ...base, composerDir: files({ 'composer.lock': lock, 'composer.json': {} }) })
    expect(crawled[0]!.drupal).toEqual({ core: '11.4.6', profile: 'minimal', modules: { token: '1.15.0' } })
    expect(out.at(-1)).toBe('recorded p from Drupal 11.4.6: 2 files')
  })

  it('names the patches when the config says the site is patched', async () => {
    const { crawled } = await run({ ...base, patched: true, composerDir: files({ 'composer.lock': lock, 'composer.json': { extra: { patches: { 'drupal/token': { 'A fix': 'https://example.com/fix.patch' } } } } }) })
    expect(crawled[0]!.drupal.patches).toEqual({ token: ['A fix'] })
  })

  it('stops with 1 at a patches file that is not JSON, names it and leaves out its text', async () => {
    const composerDir = files({ 'composer.lock': lock, 'composer.json': {}, 'patches.json': '{"patches": hush}' })
    const { code, err, crawled } = await run({ ...base, patched: true, composerDir })
    expect(code).toBe(1)
    expect(err).toEqual([expect.stringMatching(/patches\.json is not valid JSON/)])
    expect(err.join()).not.toContain('hush')
    expect(crawled).toEqual([])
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
    expect(err).toEqual([`${composerDir}/composer.lock names no drupal/core, and the core version is read from there.`])
    expect(crawled).toEqual([])
  })
})
