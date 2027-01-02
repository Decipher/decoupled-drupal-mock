import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { USAGE } from '../src/args'
import { main } from '../src/cli'
import { setupScript, teardownScript } from '../src/read-client'
import type { DrushSite } from '../src/site/drush'
import { SiteError } from '../src/site/errors'
import { commandLine } from '../src/version'

const SECRET = 'a1b2'.repeat(16)
const client = { level: 'administrator', tokenUrl: 'http://site.test/oauth/token', clientId: 'reader', clientSecret: '${SNAPSHOT_CLIENT_SECRET}', scope: 'site:read' }
const config = { site: 'http://site.test', access: client }
const names = { baseUrl: 'http://site.test', clientId: 'reader', scope: 'site:read' }
const DIR = '--site-dir=site'
const USER = '--user=reader'
/** The least a command takes to run on a site. */
const OPTIONS = { setup: [DIR, USER], teardown: [DIR] }

/** Runs a command on a config, with a drush that prints this answer. The environment has no secret, as before `setup`. */
const run = async (command: 'setup' | 'teardown', given: unknown, options: string[], answer: unknown = {}, env: Record<string, string> = {}) => {
  const path = join(mkdtempSync(join(tmpdir(), 'setup-')), 'snapshot.config.json')
  writeFileSync(path, JSON.stringify(given))
  const out: string[] = []
  const err: string[] = []
  const scripts: string[] = []
  const sites: DrushSite[] = []
  const code = await main([command, path, ...options], env, {
    stdout: (line) => out.push(line),
    stderr: (line) => err.push(line),
    crawl: () => { throw new Error('called') },
    drush: (site) => {
      sites.push(site)
      return (script) => {
        scripts.push(script)
        if (answer instanceof Error) throw answer
        return JSON.stringify(answer)
      }
    },
  })
  return { code, out, err, scripts, sites }
}

const made = { created: ['the scope site_read, which grants the role administrator', 'the consumer reader, which acts as the account reader'], account: 'reader', keys: true, secret: SECRET }

describe('the setup command', () => {
  it('runs its script on the site it is given, and prints what that created and the secret once', async () => {
    const { code, out, err, scripts, sites } = await run('setup', config, [DIR, USER], made)
    expect({ code, err }).toEqual({ code: 0, err: [] })
    expect(sites).toEqual([{ bin: resolve('site/vendor/bin/drush'), cwd: resolve('site'), uri: 'http://site.test' }])
    expect(scripts).toEqual([setupScript(names, { role: 'administrator', user: 'reader' })])
    expect(out).toEqual([
      `\`setup\` writes to the Drupal in ${resolve('site')}, which the config says is http://site.test.`,
      'Created the scope site_read, which grants the role administrator.',
      'Created the consumer reader, which acts as the account reader.',
      expect.stringMatching(/shown once/),
      SECRET,
    ])
  })

  it('says that a site with the client was not changed, and how to get another secret', async () => {
    const { code, out } = await run('setup', config, [DIR, USER], { created: [], account: 'reader', keys: true })
    expect(code).toBe(0)
    expect(out.slice(1)).toEqual(['The site has the client reader already, acting as the account reader. Nothing was changed.', `Its secret is not shown again. For a new one, run \`${commandLine('teardown')}\` and then \`${commandLine('setup')}\`. Give both the same config and --site-dir as now. --user and --role are for \`setup\` only.`])
  })

  it('names the command for a key pair when the site has none, and creates none', async () => {
    const { code, out, scripts } = await run('setup', config, [DIR, USER], { ...made, keys: false })
    expect(code).toBe(0)
    expect(out.join('\n')).toMatch(/has no key pair.*drush simple-oauth:generate-keys.*\/admin\/config\/people\/simple_oauth/)
    expect(scripts.join()).not.toMatch(/generate|openssl|getEditable/)
  })

  it('names the client `snapshot` for a config without one, and says what to add to the config', async () => {
    const { out, scripts } = await run('setup', { site: config.site }, [DIR, USER], made)
    expect(scripts).toEqual([setupScript({ ...names, clientId: 'snapshot', scope: 'snapshot' }, { role: 'administrator', user: 'reader' })])
    expect(out).toContain('Name the client in the config\'s `access`: clientId snapshot, scope snapshot.')
  })

  it('takes the role and the account from the command line, and the names from the environment or the old keys', async () => {
    const { scripts } = await run('setup', { baseUrl: '${SITE}', auth: { ...client, clientId: '${CLIENT}' } }, [DIR, '--role=editor', '--user=ann=b'], made, { SITE: 'http://site.test', CLIENT: 'reader' })
    expect(scripts).toEqual([setupScript(names, { role: 'editor', user: 'ann=b' })])
  })

  it.each([
    ['mistake', 1],
    ['site', 2],
    ['guard', 4],
  ])('exits by why the script refused: %s', async (refused, code) => {
    expect(await run('setup', config, [DIR, USER], { refused, message: 'Not here.' })).toMatchObject({ code, err: ['Not here.'], out: [expect.stringMatching(/^`setup` writes/)] })
  })

  it('exits 2 when drush fails, or answers nothing', async () => {
    expect(await run('setup', config, [DIR, USER], new SiteError('drush failed.'))).toMatchObject({ code: 2, err: ['drush failed.'] })
    expect(await run('setup', config, [DIR, USER], null)).toMatchObject({ code: 2, err: [expect.stringMatching(/printed no answer/)] })
  })
})

describe('the account `setup` reads as', () => {
  it.each([['a run', DIR], ['--print', '--print']])('has to be named, for %s', async (_, option) => {
    const { code, out, err, sites } = await run('setup', config, [option], made)
    expect({ code, out, sites }).toEqual({ code: 1, out: [], sites: [] })
    expect(err).toEqual(['`setup` needs --user=<name>, the account the client reads as. It will not choose one for you, as it could be user 1, whom Drupal lets do anything by default. Name another account, one made for this.', `\n${USAGE}`])
  })

  it('may be user 1, with a warning on standard error', async () => {
    const warning = 'The account admin is user 1.'
    const { code, out, err } = await run('setup', config, [DIR, '--user=admin'], { ...made, warning })
    expect({ code, err }).toEqual({ code: 0, err: [warning] })
    expect(out.join()).not.toContain(warning)
    expect(out.at(-1)).toBe(SECRET)
  })

  it('is never picked by the script, which looks for user 1 and warns', () => {
    const script = setupScript(names, { role: 'administrator', user: 'reader' })
    expect(script).not.toMatch(/getQuery|range\(/)
    expect(script).toContain(`if ((int) $account->id() === 1) $made['warning'] = "The account $user_name is user 1, whom Drupal lets do anything by default. The client works, but another account with the role $role is safer. For one, run \`${commandLine('teardown')}\`, then setup with --user.";`)
  })
})

describe('an account with a preferred language', () => {
  const script = setupScript(names, { role: 'administrator', user: 'reader' })
  const refusal = script.split('\n').find((line) => line.includes('prefers the language')) ?? ''

  it('is looked for only where a site of several languages detects one by the account', () => {
    expect(script).toContain('$language = $account->getPreferredLangcode(FALSE);')
    expect(script).toContain("$by_account = array_filter(\\Drupal::config('language.types')->get('negotiation') ?: [], static fn (array $type): bool => isset($type['enabled']['language-user']));")
    expect(refusal).toContain('if ($language && $by_account && \\Drupal::languageManager()->isMultilingual()) return $refuse(\'mistake\', ')
  })

  it('is refused before anything is saved, and after the account was found to be fit', () => {
    expect(refusal).not.toBe('')
    expect(script.indexOf(refusal)).toBeLessThan(script.indexOf('->create('))
    expect(script.indexOf(refusal)).toBeLessThan(script.indexOf('->save()'))
    expect(script.indexOf(refusal)).toBeGreaterThan(script.indexOf('lacks the role'))
  })

  it('is told what to change, in a command with its own id', () => {
    expect(refusal).toContain('Nothing was changed.')
    expect(refusal).toContain('->set("preferred_langcode", "")->save();')
    expect(refusal).toContain("str_replace('<uid>', (string) $account->id(), ")
  })

  it('is told to run it on the site of the config, as drush takes the default one of a multisite', () => {
    const refusalFor = (baseUrl: string): string => setupScript({ ...names, baseUrl }, { role: 'administrator', user: 'reader' })
    expect(refusal).toContain(String.raw`vendor/bin/drush --uri=\'http://site.test\' php:eval `)
    expect(refusalFor("https://b.site.test:8443/it's/")).toContain(String.raw`vendor/bin/drush --uri=\'https://b.site.test:8443/it%27s\' php:eval `)
  })

  it('exits 1 with what the script says, and creates nothing', async () => {
    const message = 'The account reader prefers the language en.'
    expect(await run('setup', config, [DIR, USER], { refused: 'mistake', message })).toMatchObject({ code: 1, err: [message], out: [expect.stringMatching(/^`setup` writes/)] })
  })

  it('is refused by the script of --print too', async () => {
    expect((await run('setup', config, ['--print', USER])).out[0]).toContain(refusal)
  })
})

describe('setup --print', () => {
  it('prints a PHP file with the command to run it, and runs nothing', async () => {
    const { code, out, err, sites } = await run('setup', config, ['--print', USER])
    expect({ code, err, sites }).toEqual({ code: 0, err: [], sites: [] })
    expect(out).toHaveLength(1)
    expect(out[0]).toMatch(/^<\?php\n/)
    expect(out[0]).toContain("vendor/bin/drush --uri='http://site.test' php:script ./snapshot-setup.php")
    expect(out[0]!.endsWith(setupScript(names, { role: 'administrator', user: 'reader' }))).toBe(true)
  })

  it('has the site make the secret, so neither the script nor the environment\'s is printed', async () => {
    const { out } = await run('setup', config, ['--print', USER], {}, { SNAPSHOT_CLIENT_SECRET: SECRET })
    expect(out[0]).toContain('random_bytes(32)')
    expect(out[0]).not.toContain(SECRET)
  })

  it('warns about a site that may be production, on standard error', async () => {
    const { code, out, err } = await run('setup', { ...config, site: 'https://www.example.org' }, ['--print', USER])
    expect(code).toBe(0)
    expect(err).toEqual([expect.stringMatching(/may be production/)])
    expect(out[0]).toMatch(/^<\?php/)
  })
})

describe('the teardown command', () => {
  it('prints what it removed, and what it left as somebody else\'s', async () => {
    const { code, out, scripts } = await run('teardown', config, [DIR], { removed: ['the consumer reader'], left: ['the scope site_read'] })
    expect(code).toBe(0)
    expect(scripts).toEqual([teardownScript(names)])
    expect(out.slice(1)).toEqual(['Removed the consumer reader.', 'Left the scope site_read, which `setup` did not create.'])
  })

  it('says when there was nothing to remove', async () => {
    expect((await run('teardown', config, [DIR], { removed: [], left: [] })).out.slice(1)).toEqual(['The site has nothing that `setup` created with these names. Nothing was removed.'])
  })
})

describe.each(['setup', 'teardown'] as const)('%s, before it runs anything,', (command) => {
  it('exits 4 for a site that may be production, whatever the config allows', async () => {
    const { code, out, err, sites } = await run(command, { ...config, site: 'https://www.example.org', allowProduction: true }, OPTIONS[command])
    expect({ code, out, sites }).toEqual({ code: 4, out: [], sites: [] })
    expect(err).toEqual([expect.stringMatching(/may be production.*reads only the host name, and can be wrong.*No option allows it/)])
  })

  it.each([
    [{}, [], /has no address of the site\. Give it as `site`, a string\./],
    [null, [], /has no address of the site/],
    [{ site: { core: '11.5.1' } }, [], /has no address of the site/],
    [{ ...config, baseUrl: 'http://site.test' }, [], /^`baseUrl` and `site` are two names of one setting\. Keep `site`\.$/],
    [{ ...config, site: 'site.test' }, [], /`site` must be a full address/],
    [{ ...config, access: { ...client, clientId: 'a?>b' } }, [], /`access\.clientId` must be/],
    [{ ...config, access: { ...client, scope: 7 } }, [], /`access\.scope` must be/],
    [config, ['--site-dir'], /--site-dir needs a value, as --site-dir=<value>/],
    [config, ['--allow-production-writes'], /does not take the option --allow-production-writes/],
  ])('exits 1 for a mistake: %j %j', async (given, options, message) => {
    const { code, err, sites } = await run(command, given, [...OPTIONS[command], ...options])
    expect({ code, sites }).toEqual({ code: 1, sites: [] })
    expect(err[0]).toMatch(message)
  })

  it('exits 1 without the directory of the site', async () => {
    const { code, err, sites } = await run(command, config, OPTIONS[command].filter((option) => option !== DIR))
    expect({ code, sites }).toEqual({ code: 1, sites: [] })
    expect(err[0]).toMatch(/needs --site-dir=<dir>/)
  })
})

describe('the options', () => {
  it('names one that takes no value, without the value it was given', async () => {
    expect((await run('setup', config, ['--print=hush'])).err).toEqual(['The option --print takes no value.', `\n${USAGE}`])
  })

  it('names what to use for --plan, which `record` has', async () => {
    const { code, err, sites } = await run('setup', config, ['--plan', USER])
    expect({ code, sites, message: err[0] }).toEqual({ code: 1, sites: [], message: '`setup` does not take the option --plan. Use --print, which prints the script and runs nothing.' })
    expect((await run('teardown', config, ['--plan'])).err[0]).toBe('`teardown` does not take the option --plan. `setup --print` says what to remove by hand, and runs nothing.')
  })

  it('has no --print for teardown', async () => {
    expect((await run('teardown', config, ['--print'])).err[0]).toBe('`teardown` does not take the option --print.')
  })
})

describe('the scripts', () => {
  /** The UUIDs a script names, which are how `teardown` knows what `setup` made. */
  const uuids = (script: string) => [...script.matchAll(/_uuid = '([^']*)'/g)].map(([, uuid]) => uuid)

  it('name the same two UUIDs, which other names do not have', () => {
    const own = uuids(setupScript(names, { role: 'administrator', user: 'reader' }))
    expect(own).toHaveLength(2)
    for (const uuid of own) expect(uuid).toMatch(/^[\da-f]{8}-[\da-f]{4}-8[\da-f]{3}-8[\da-f]{3}-[\da-f]{12}$/)
    expect(uuids(teardownScript(names))).toEqual(own)
    expect(uuids(setupScript(names, { role: 'editor', user: 'ann' }))).toEqual(own)
    for (const uuid of uuids(teardownScript({ ...names, clientId: 'other', scope: 'other' }))) expect(own).not.toContain(uuid)
  })

  it('write a name as PHP does, so a quote does not end it', () => {
    expect(setupScript(names, { role: 'administrator', user: String.raw`O'Neil\ ` })).toContain(String.raw`$user_name = 'O\'Neil\\ ';`)
  })

  it('delete only what was found by its UUID', () => {
    const script = teardownScript(names)
    expect(script.match(/\$\w+->delete\(\)/g)).toEqual(['$consumer->delete()', '$scope->delete()'])
    expect(script).toContain("$consumer = current($consumers->loadByProperties(['uuid' => $consumer_uuid]))")
    expect(script).toContain("$scope = current($scopes->loadByProperties(['uuid' => $scope_uuid]))")
  })
})

describe.each([['setup', setupScript(names, { role: 'administrator', user: 'reader' })], ['teardown', teardownScript(names)]] as const)('the site that %s writes to', (command, script) => {
  it('is named to drush by the address of the config', async () => {
    const { sites } = await run(command, { ...config, site: 'http://b.test:8080/two/' }, OPTIONS[command], { created: [], removed: [], left: [] })
    expect(sites).toMatchObject([{ uri: 'http://b.test:8080/two' }])
  })

  it('is checked before the script asks it anything', () => {
    const checks = ['getHttpHost() !== $host', "get('trusted_host_patterns', [])", 'if (!$is_named && !$is_only)'].map((text) => script.indexOf(text))
    expect(checks).not.toContain(-1)
    expect(Math.max(...checks)).toBeLessThan(script.indexOf('entityTypeManager'))
    expect(script.match(/'refused' => 'guard', 'message' => "\$message Nothing was changed\."/g)).toHaveLength(1)
  })

  it('has to be named in full, with its port and its path', () => {
    expect(script).toContain("$site_names = ['site.test'];")
    expect(teardownScript({ ...names, baseUrl: 'https://b.test:8080/two/' })).toContain("$site_names = ['8080.b.test.two', 'b.test.two'];")
  })

  it('stops the command when it is another one', async () => {
    const message = 'No site of this Drupal is named for site.test in full.'
    expect(await run(command, config, OPTIONS[command], { refused: 'guard', message })).toMatchObject({ code: 4, err: [message] })
  })
})
