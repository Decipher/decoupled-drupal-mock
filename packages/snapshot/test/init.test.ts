/** The wizard from its first question to the config it writes, with its answers given by a script. */

import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AI_USE_PAGE, SANITIZATION, STATEMENT } from '../src/ai-use'
import { main } from '../src/cli'
import { readConfig } from '../src/config/index'
import * as production from '../src/production'
import { commandLine } from '../src/version'
import { SHOWN_FOR_NOW } from '../src/wizard/content-steps'
import { row, serveSite } from './sanitize-site'
import { scripted } from './scripted'
import { closeServers, lines, serve } from './serve'
import type { Answer, Seen } from './serve'
import { hiddenLanguages, index, inLanguage, LIST, listed, missing, oneLanguage, twoLanguages } from './wizard-site'

afterEach(() => { closeServers(); vi.restoreAllMocks() })

const SECRET = 'made-up-for-this-test'
const never = (): never => { throw new Error('called') }
const user = (attributes: Record<string, unknown>): Answer => ({ body: { data: [{ type: 'user--user', id: 'u', attributes }] } })

/** A site that gives a token and lets it read an account, beside some answers. */
const site = (answers: Record<string, Answer>, more: (request: Seen) => Answer | undefined = () => undefined) => serve((request) => more(request) ?? answers[request.url]
  ?? (request.url === '/oauth/token' ? { body: { access_token: 'granted', expires_in: 300 } } : undefined)
  ?? (request.url.startsWith('/jsonapi/user/user') && request.headers.authorization ? user({ name: 'a', mail: 'a@example.com' }) : undefined))

type Answers = Parameters<typeof scripted>[0]

/** Runs `init` in a folder of its own. `Address of the site` is answered with the site, unless the test does. */
const init = async (base: string, answers: Answers = {}, { env = {}, before = {} }: { env?: Record<string, string>, before?: Record<string, string> } = {}) => {
  const dir = mkdtempSync(join(tmpdir(), 'init-'))
  for (const [name, text] of Object.entries(before)) writeFileSync(join(dir, name), text)
  const path = join(dir, 'snapshot.config.json')
  const { prompter, asked, left } = scripted(Array.isArray(answers) ? answers : { 'Address of the site': base, 'Record now': 'no', 'Folder to write': join(dir, 'snapshot'), ...answers })
  const out: string[] = []
  const err: string[] = []
  const code = await main(['init', path], env, { stdout: (line) => out.push(line), stderr: (line) => err.push(line), drush: never, crawl: never, sleep: async () => undefined, prompter })
  const config = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown> : undefined
  const example = join(dir, '.env.example')
  return {
    code, err, asked, left, config, dir, path, text: [...out, ...err].join('\n'),
    example: existsSync(example) ? readFileSync(example, 'utf8') : undefined,
    /** Everything the wizard wrote or printed. */
    everything: () => [...readdirSync(dir, { recursive: true, withFileTypes: true }).filter((file) => file.isFile()).map((file) => readFileSync(join(file.parentPath, file.name), 'utf8')), ...out, ...err, ...asked].join('\n'),
  }
}

describe('return through every question', () => {
  it('gives a visitor\'s config with the rules as they are and the files bundled, which `record --plan` takes', async () => {
    const { base, seen } = await site(twoLanguages(['node--page', 'user--user']))
    const { code, config, dir, example, text, err } = await init(base)
    expect({ code, err }).toEqual({ code: 0, err: [] })
    expect(config).toEqual({
      name: 'snapshot', site: base, out: join(dir, 'snapshot'), languages: { en: 'en', es: 'es' }, defaultLanguage: 'en',
      drupal: { core: 'unknown', modules: {} }, files: { mode: 'bundle' },
    })
    expect(readConfig(config, {})).toHaveProperty('config')
    expect(example).toBe('# The snapshot config reads nothing from the environment.\n')
    expect(text).toContain('This is a plan. Nothing but the index was read, and nothing is written.\n')
    expect(text).toContain('Read as: a visitor')
    // The first screen has the statements, and no output has an escape sequence.
    expect(text).toContain(`\n${STATEMENT}\n${SANITIZATION}\n  ${AI_USE_PAGE}\n`)
    expect(text).toContain('Whoever makes it and whoever shares it is responsible for it.')
    expect(text).toContain('docs/sanitization.md')
    expect(text).not.toContain('\u001b')
    expect(seen.every(({ method, headers }) => method === 'GET' && !headers.authorization)).toBe(true)
    expect(text).toMatch(/`init` sent \d+ GET and HEAD requests, and 0 token requests\./)
  })

  it('records the site too, and `record` with the same config gives the same snapshot', async () => {
    const { base } = await serveSite({ types: { 'node--page': [row('node--page', 'a', { title: 'A page' })] } })
    const { code, dir, path, text } = await init(base, { 'Record now': '' })
    expect(code, text).toBe(0)
    const manifestOf = () => JSON.parse(readFileSync(join(dir, 'snapshot', 'manifest.json'), 'utf8')) as { files: unknown, snapshot: { access: string, sanitize: { sanitized: boolean } } }
    const first = manifestOf()
    expect(first.snapshot).toMatchObject({ access: 'visitor', sanitize: { sanitized: true } })
    expect(await main(['record', path], {}, { stdout: () => undefined, stderr: () => undefined, drush: never, crawl: never })).toBe(0)
    expect(manifestOf().files).toEqual(first.files)
  })
})

describe('where `init` runs', () => {
  it('needs a terminal, and names `record` without one', async () => {
    const err: string[] = []
    expect(await main(['init'], {}, { stdout: never, stderr: (line) => err.push(line), drush: never, crawl: never })).toBe(1)
    expect(err.join()).toContain(`An unattended run uses \`${commandLine('record <config>')}\`.`)
  })

  it('is what a terminal gets without a command', async () => {
    const { prompter, asked } = scripted(['no'])
    const out: string[] = []
    expect(await main([], {}, { stdout: (line) => out.push(line), stderr: never, drush: never, crawl: never, prompter })).toBe(0)
    expect(asked).toEqual(['Go on? (yes/no) [yes]: '])
    expect(out.at(-1)).toBe('Nothing was written.')
  })
})

describe('the files of `init`', () => {
  it('replace an earlier config only after a yes', async () => {
    const { base, seen } = await site(oneLanguage(['node--page']))
    const before = { 'snapshot.config.json': '{ "name": "mine" }' }
    const kept = await init(base, {}, { before })
    expect([kept.code, kept.config, kept.asked.length, seen.length]).toEqual([0, { name: 'mine' }, 1, 0])
    expect(kept.text).toContain('was left as it is.')
    expect((await init(base, { 'Replace it': 'yes' }, { before })).config).toMatchObject({ site: base })
  })

  it('name the variable of a secret and hold no secret, which the run still uses', async () => {
    const { base, seen } = await site(oneLanguage(['node--page', 'user--user']))
    const before = { '.env.example': 'APP_KEY=\nexport SNAPSHOT_OTHER=' }
    const result = await init(base, { 'Access level': 'administrator', 'Read as an administrator': 'yes', 'secret of the client': SECRET }, { before })
    expect(result.code, result.text).toBe(0)
    expect(result.config).toMatchObject({ access: { level: 'administrator', tokenUrl: `${base}/oauth/token`, clientId: 'snapshot', scope: 'snapshot', clientSecret: '${SNAPSHOT_CLIENT_SECRET}' } })
    expect(result.example).toBe(`${before['.env.example']}\n\n# Read by the snapshot config. Set each in the environment, and keep its value out of the repository.\nSNAPSHOT_CLIENT_SECRET=\n`)
    expect(result.everything()).not.toContain(SECRET)
    expect(result.everything()).not.toContain('granted')
    // One token for the test, and one for the plan.
    const posts = seen.filter(({ method }) => method !== 'GET')
    expect(posts.map(({ method, url }) => `${method} ${url}`)).toEqual(['POST /oauth/token', 'POST /oauth/token'])
    expect(posts.every(({ body }) => body.includes(SECRET))).toBe(true)
    expect(result.text).toContain('It reads more than a visitor')
    expect(result.text).toContain('Read as: an administrator, then a visitor')
    expect(result.text).toContain('and 1 token requests.')
  })

  it('leave an `.env.example` that names the variable as it is', async () => {
    const { base } = await site(oneLanguage(['user--user']))
    const { example, text } = await init(base, { 'Access level': 'administrator', 'Read as an administrator': 'yes', How: 'token', 'The token': SECRET }, { before: { '.env.example': 'SNAPSHOT_ACCESS_TOKEN=\n' } })
    expect(example).toBe('SNAPSHOT_ACCESS_TOKEN=\n')
    expect(text).toContain('has what it needs, and was left as it is.')
  })

  it('are not written with the secret in another answer', async () => {
    const { base } = await site(oneLanguage(['user--user']))
    const answers = { 'Access level': 'administrator', 'Read as an administrator': 'yes', 'secret of the client': SECRET, 'Name of the snapshot': [`my-${SECRET}`, 'fine'] }
    const { config, text, everything } = await init(base, answers)
    expect(text).toContain('That has the secret in it, which no file may hold.')
    expect(config).toMatchObject({ name: 'fine' })
    expect(everything()).not.toContain(SECRET)
    // One that was given before the secret is known for one only at the end.
    const early = await init(base, { ...answers, 'Install profile': SECRET })
    expect([early.code, early.config]).toEqual([1, undefined])
    expect(early.err.join()).toContain('One of the answers has a secret in it, so nothing was written.')
    expect(early.everything()).not.toContain(SECRET)
  })

  it('are not written with a secret that was given up, typed or from the environment', async () => {
    const refusing = ({ url, body }: Seen): Answer | undefined => url === '/oauth/token' && body.includes(SECRET) ? { status: 401, body: { error: 'invalid_client' } } : undefined
    const { base } = await site(oneLanguage(['user--user']), refusing)
    const admin = { 'Access level': 'administrator', 'Read as an administrator': 'yes' }
    const typed = await init(base, { ...admin, 'secret of the client': [SECRET, 'the-right-one'], 'Client id': ['', SECRET, 'mine'] })
    expect(typed.text).toContain('That has the secret in it, which no file may hold.')
    expect(typed.config).toMatchObject({ access: { clientId: 'mine' } })
    expect(typed.everything()).not.toContain(SECRET)
    const early = await init(base, { ...admin, 'Install profile': SECRET, 'secret of the client': [SECRET, 'the-right-one'] })
    expect([early.code, early.config]).toEqual([1, undefined])
    // The site takes the token and shows no more with it, so the visitor's access is chosen after all.
    const { base: closed } = await site({ ...oneLanguage(['user--user']), '/jsonapi/user/user?page%5Blimit%5D=1': { body: { data: [] } } })
    const visitor = await init(closed, { ...admin, 'Install profile': SECRET, How: 'token', 'What now': 'visitor' }, { env: { SNAPSHOT_ACCESS_TOKEN: SECRET } })
    expect([visitor.code, visitor.config]).toEqual([1, undefined])
    expect(visitor.everything()).not.toContain(SECRET)
  })
})

describe('the address of the site', () => {
  it('is asked for again until there is a JSON:API index at it', async () => {
    const login = await serve(() => ({ headers: { 'content-type': 'text/html' }, body: '<form>Sign in</form>' }))
    const { base } = await site(oneLanguage(['node--page']))
    const { code, text, config } = await init(base, { 'Address of the site': ['example', `${base}/?a=b`, 'http://ann:x@site.test', login.base, `${base}/`] })
    expect(code).toBe(0)
    expect(text).toContain('The address did not answer with a JSON:API index. /jsonapi is not a JSON:API index')
    expect(text).toContain('without a query')
    expect(text).toContain('must be a full address')
    expect(text).toContain('holds a user name or a password')
    expect(config).toMatchObject({ site: base })
  })

  it('is left alone when a rule says to stop, and the exit code is the one of a site that failed', async () => {
    vi.spyOn(production, 'mayBeProduction').mockReturnValue(true)
    const { base, seen } = await serve(() => ({ status: 503 }))
    const { code, err, config } = await init(base)
    expect(code).toBe(2)
    expect(err.join()).toContain('Stopped by `politeness.stopOn503`')
    expect([seen.length, config]).toEqual([1, undefined])
  })

  it('shows each thing it told and how, with the customers\' data of Commerce', async () => {
    const { base } = await site({ ...oneLanguage(['commerce_order--default', 'commerce_product--shirt', 'node--page']), '/jsonapi/decoupled/settings': { body: {} } })
    const { text, config } = await init(base)
    expect(text).toContain('  Drupal 11: the X-Generator header')
    expect(text).toContain('  Commerce: the index lists commerce_order--default')
    expect(text).toContain('  Decoupled Settings: /jsonapi/decoupled/settings answered 200')
    expect(text).toContain('Commerce holds data of customers in commerce_order--default. The rules leave these out.')
    expect(config).toMatchObject({ drupal: { core: 'unknown', modules: { commerce: 'unknown', decoupled_settings: 'unknown' } } })
  })

  it('takes what the site runs by hand, or from its lock file', async () => {
    const quiet = { ...oneLanguage(['node--page']), '/jsonapi': { body: { links: { 'node--page': { href: '/jsonapi/node/page' } } } } }
    const { base } = await site(quiet)
    const byHand = await init(base, { 'Version of core': ['11', '11.5.1'], 'Install profile': 'standard', Modules: ['Not-One', 'group, pathauto@1.13.0'] })
    expect(byHand.config).toMatchObject({ drupal: { core: '11.5.1', profile: 'standard', modules: { group: 'unknown', pathauto: '1.13.0' } } })
    expect(byHand.text).toContain('The version of Drupal: the site does not say.')
    expect(byHand.text).toContain('Not-One is not the name of a module')
    const folder = mkdtempSync(join(tmpdir(), 'composer-'))
    writeFileSync(join(folder, 'composer.json'), '{}')
    writeFileSync(join(folder, 'composer.lock'), JSON.stringify({ packages: [{ name: 'drupal/core', version: '11.4.2' }, { name: 'drupal/group', version: '3.3.0' }] }))
    const fromLock = await init(base, { 'Folder with the composer': ['nowhere', folder], 'Install profile': 'standard' })
    expect(fromLock.code, fromLock.text).toBe(0)
    expect(fromLock.config).toMatchObject({ composerDir: folder, drupal: { profile: 'standard' } })
    expect(fromLock.text).toContain('The lock file has Drupal 11.4.2 and 1 projects.')
    expect((await init(base, { 'Folder with the composer': folder })).config).not.toHaveProperty('drupal')
  })
})

describe('going back', () => {
  it('goes to the step before that asked something, and keeps what was answered there', async () => {
    const { base } = await site(oneLanguage(['node--page']))
    // The production step asks nothing of this site, so `back` from the languages is for the address.
    const { asked, code, text } = await init(base, { Languages: ['back', ''], 'Address of the site': [base, ''], 'Name of the snapshot': ['mine', ''], 'Record now': ['back', 'no'] })
    expect(code, text).toBe(0)
    const addresses = asked.filter((question) => question.startsWith('Address'))
    expect(addresses).toEqual(['Address of the site: ', `Address of the site [${base}]: `])
    expect(asked.filter((question) => question.startsWith('Name of'))).toEqual(['Name of the snapshot [snapshot]: ', 'Name of the snapshot [mine]: '])
  })

  it('stays at the first step there', async () => {
    const { asked, code } = await init('', ['back', 'no'])
    expect([code, asked.length]).toEqual([0, 2])
  })
})

describe('the languages', () => {
  const languages = (config: Record<string, unknown> | undefined) => [config!.languages, config!.defaultLanguage]

  it('are added by hand where a visitor may not list them, and tried on the site', async () => {
    const { base } = await site({ ...hiddenLanguages(['node--page']), '/fr/jsonapi': missing() })
    const { config, text } = await init(base, { Languages: ['en es', 'en, fr=fr', 'en, es=es'], 'Default language': ['de', 'es'] })
    expect(text).toContain('The site has a list of languages that a visitor may not read.')
    expect(text).toContain('Each language needs a prefix of its own')
    expect(text).toContain('/fr/jsonapi answered 404.')
    expect(text).toContain('Name one of en, es.')
    expect(languages(config)).toEqual([{ en: '', es: 'es' }, 'es'])
  })

  it('are taken as they are given when the operator says so', async () => {
    const { base } = await site({ ...oneLanguage(['node--page']), [LIST]: listed(['en', 'pt-br']), '/pt-br/jsonapi': missing() })
    const { config, text, code } = await init(base, { Languages: ['1', 'en, pt-br=pt'], 'all the same': 'yes' })
    expect(text).toContain('The site lists pt-br too, under a prefix that is not the langcode.')
    expect(text).toContain('Write each language as its langcode')
    expect(languages(config)).toEqual([{ en: '', 'pt-br': 'pt' }, 'en'])
    // `record --plan` then says what is wrong. The config is there to be put right.
    expect(code).toBe(2)
  })

  it('can have a prefix with a full stop in it, as the site gives it', async () => {
    const { base } = await site({ [LIST]: listed(['en'], '/en.gb'), '/jsonapi': index(['node--page']), '/en.gb/jsonapi': index(['node--page'], 'en', '/en.gb') })
    const { config, asked } = await init(base)
    expect(asked.filter((question) => question.startsWith('Languages'))).toEqual(['Languages, each with its prefix after `=` [en=en.gb]: '])
    expect(languages(config)).toEqual([{ en: 'en.gb' }, 'en'])
  })

  it('are English without a prefix where the site names none', async () => {
    const { base } = await serveSite({ types: { 'node--page': [] } })
    const { config, text } = await init(base)
    expect(text).toContain('No answer of the site names its language')
    expect(languages(config)).toEqual([{ en: '' }, 'en'])
  })
})

describe('a site that may be production', () => {
  it('is read as a visitor after a yes, and another can be named instead', async () => {
    const may = vi.spyOn(production, 'mayBeProduction').mockReturnValue(true)
    const { base } = await site(oneLanguage(['node--page']))
    const { asked, text, config, err } = await init(base, { 'Read this site': ['no', ''], 'Address of the site': [base, ''] })
    expect(may).toHaveBeenCalled()
    expect(asked.filter((question) => question.startsWith('Address'))).toHaveLength(2)
    expect(text).toContain('A copy is the better one to record. This one is read with a wait of 250 ms between requests.')
    expect(config).not.toHaveProperty('allowProduction')
    expect(err.join()).toContain('may be production')
  })

  it('is read as an administrator only when its host name is typed', async () => {
    vi.spyOn(production, 'mayBeProduction').mockReturnValue(true)
    const { base } = await site(oneLanguage(['node--page', 'user--user']))
    const answers = { 'Access level': 'administrator', 'secret of the client': SECRET }
    const refused = await init(base, { ...answers, 'to allow it': 'yes' })
    expect(refused.config).not.toHaveProperty('access')
    expect(refused.config).not.toHaveProperty('allowProduction')
    expect(refused.text).toContain('The site is read as a visitor.')
    const allowed = await init(base, { ...answers, 'to allow it': '127.0.0.1' })
    expect(allowed.asked).toContain('Type 127.0.0.1 to allow it [none]: ')
    expect(allowed.config).toMatchObject({ allowProduction: true, access: { level: 'administrator' } })
    expect(allowed.code, allowed.text).toBe(0)
  })
})

describe('an administrator\'s access', () => {
  const admin = { 'Access level': ['administrator', 'administrator'], 'Read as an administrator': ['yes', 'yes'] }

  it('needs a yes, and is a visitor\'s without one', async () => {
    const { base, seen } = await site(oneLanguage(['node--page']))
    expect((await init(base, { 'Access level': 'administrator' })).config).not.toHaveProperty('access')
    expect(seen.filter(({ method }) => method === 'POST')).toEqual([])
  })

  it('is explained, and written without its secret when that comes later', async () => {
    const { base, seen } = await site(oneLanguage(['node--page']))
    const { code, text, example, asked } = await init(base, { ...admin, How: ['how', 'client'] })
    expect(code).toBe(0)
    expect(text).toContain(`\`${commandLine('setup --user=<name> --print')}\` prints a script`)
    expect(text).toContain('The access was not tried. Set SNAPSHOT_CLIENT_SECRET before you record.')
    expect(text).toMatch(/Set what .*\.env\.example names, then run `npx decoupled-drupal-mock-snapshot\S* record .*snapshot\.config\.json --plan`\./)
    expect(text).not.toContain('This is a plan.')
    expect(example).toContain('SNAPSHOT_CLIENT_SECRET=\n')
    expect(asked.at(-1)).toContain('Folder to write it to')
    expect(seen.filter(({ method }) => method === 'POST')).toEqual([])
  })

  it('takes a secret from the environment, and asks for another when the site refuses it', async () => {
    const { base, seen } = await site(oneLanguage(['user--user']), ({ url, body }) => url === '/oauth/token' && !body.includes(SECRET) ? { status: 401, body: { error_description: 'Client authentication failed' } } : undefined)
    const { code, text, everything } = await init(base, { ...admin, 'secret of the client': SECRET }, { env: { SNAPSHOT_CLIENT_SECRET: 'an-old-one' } })
    expect(code, text).toBe(0)
    expect(text).toContain('The secret of the client is taken from SNAPSHOT_CLIENT_SECRET.')
    expect(text).toContain('The token request failed: Client authentication failed.')
    expect(everything()).not.toMatch(/an-old-one|made-up-for/)
    expect(seen.filter(({ method }) => method === 'POST')).toHaveLength(3)
  })

  it('can be written though it failed, or given up', async () => {
    const { base } = await site(oneLanguage(['node--page']), ({ url }) => url === '/oauth/token' ? { status: 401, body: { error: 'invalid_client' } } : undefined)
    const kept = await init(base, { ...admin, 'secret of the client': SECRET, 'What now': 'keep' })
    expect(kept.config).toHaveProperty('access')
    // The plan tries the client too.
    expect(kept.code).toBe(2)
    const given = await init(base, { ...admin, 'secret of the client': SECRET, 'What now': 'visitor' })
    expect(given.config).not.toHaveProperty('access')
    expect(given.code).toBe(0)
  })

  it('asks for a typed secret again when the address or the token URL changes, and sends it nowhere else', async () => {
    const [first, second] = [await site(oneLanguage(['user--user'])), await site(oneLanguage(['user--user']))]
    const typed = [SECRET, 'typed-for-the-second']
    // `back` at the accounts leads to the access, and once more to the languages and the address.
    const moved = await init(first.base, { ...admin, 'Address of the site': [first.base, second.base], 'Accounts to keep': ['back', ''], 'Access level': ['administrator', 'back', 'administrator'], Languages: ['', 'back', ''], How: ['token', 'token'], 'The token': typed })
    expect(moved.code, moved.text).toBe(0)
    expect(moved.config).toMatchObject({ site: second.base })
    expect(moved.asked.filter((question) => question.startsWith('The token'))).toHaveLength(2)
    const sent = ({ seen }: typeof first): string => JSON.stringify(seen.map(({ headers, body }) => [headers.authorization, body]))
    expect(sent(first)).toContain(SECRET)
    expect(sent(second)).not.toContain(SECRET)
    expect(sent(second)).toContain(typed[1])

    const [own, other] = [await site(oneLanguage(['user--user'])), await site({})]
    const again = await init(own.base, { ...admin, 'Accounts to keep': ['back', ''], 'Token URL': ['', `${other.base}/oauth/token`], 'secret of the client': typed })
    expect(again.asked.filter((question) => question.startsWith('The secret'))).toHaveLength(2)
    expect(sent(own)).toContain(SECRET)
    expect(sent(other)).not.toContain(SECRET)
    expect(sent(other)).toContain(typed[1])
  })

  it('keeps a typed secret where nothing changed that it is for', async () => {
    const { base } = await site(oneLanguage(['user--user']))
    const { code, asked, text } = await init(base, { ...admin, 'Accounts to keep': ['back', ''], 'secret of the client': [SECRET, 'another'] })
    expect(code, text).toBe(0)
    expect(asked.filter((question) => question.startsWith('The secret'))).toHaveLength(1)
    expect(text).toContain('The secret of the client is taken from SNAPSHOT_CLIENT_SECRET.')
  })

  it('takes a token, refuses one that no header can hold, and sends no token request', async () => {
    const { base, seen } = await site(oneLanguage(['user--user']))
    const { config, text } = await init(base, { ...admin, How: ['token', 'token'], 'The token': ['two words', SECRET] })
    expect(text).toContain('`access.token` holds a space')
    expect(config).toMatchObject({ access: { level: 'administrator', token: '${SNAPSHOT_ACCESS_TOKEN}' } })
    expect(lines(seen).filter((line) => line.startsWith('POST'))).toEqual([])
  })

  it('checks the token URL as `record` does', async () => {
    const { base } = await site(oneLanguage(['node--page']))
    const { text } = await init(base, { ...admin, 'Token URL': ['/oauth/token', ''] })
    expect(text).toContain('`access.tokenUrl` must be a full address')
  })

  it('asks about drafts, and keeps them only after a warning', async () => {
    const { base } = await site(oneLanguage(['node--page']))
    const left = await init(base, admin)
    expect(left.config).toHaveProperty('access')
    expect(left.config).not.toHaveProperty('sanitize')
    expect(left.text).toContain('Unpublished content is left out.')
    expect(left.asked.filter((question) => /unpublished|draft/i.test(question))).toHaveLength(1)
    const kept = await init(base, { ...admin, 'Keep unpublished content': 'yes' })
    expect(kept.text).toContain('Unpublished content is kept.')
    // The engine does not apply the rules yet, so the wizard says what the page on sanitizing says.
    expect(kept.text).toContain(`Unpublished content, such as drafts, is left out unless you keep it. Whoever gets the snapshot can then read all of it. ${SHOWN_FOR_NOW}`)
    expect(kept.text).not.toContain('permissions allow')
    const page = readFileSync(join(import.meta.dirname, '../../../docs/sanitization.md'), 'utf8')
    expect(page.split('\n').find((line) => line.startsWith('- **The files hold [unpublished content]'))).toMatch(new RegExp(`${SHOWN_FOR_NOW}$`))
    expect(kept.config).toMatchObject({ sanitize: { unpublished: 'roles' } })
  })
})

describe('what the snapshot holds', () => {
  const types = ['node--page', 'node--log', 'user--user', 'comment--reply', 'contact_message--feedback', 'consumer--consumer', 'activity--notice', 'menu--menu']

  it('has what becomes of each type that looks personal', async () => {
    const { base } = await site(oneLanguage(types))
    const { text } = await init(base)
    for (const line of ['  user--user: kept as you choose below', '  comment--reply: what a visitor reads is kept, with its personal fields replaced', '  contact_message--feedback: left out', '  consumer--consumer: never read', '  activity--notice: decided after reading, with its personal fields replaced']) expect(text.split('\n')).toContain(line)
    expect(text).toContain('Types of content: node--page, node--log, comment--reply, contact_message--feedback, activity--notice.')
  })

  it('takes each choice, after a warning where it is a risk', async () => {
    const { base } = await site(oneLanguage(types))
    const folder = mkdtempSync(join(tmpdir(), 'requests-'))
    writeFileSync(join(folder, 'as-account.txt'), '@ann /jsonapi')
    writeFileSync(join(folder, 'requests.txt'), '# Reads\n/jsonapi/node/page\n')
    const { code, config, text } = await init(base, {
      'Accounts to keep': 'all', 'Keep all': 'yes', 'Replace their names': 'no', 'Keep them as they are': 'yes',
      'Types to keep': ['node--page', 'contact_message--feedback'], 'entered in private': 'yes',
      'Public files': 'placeholder', 'Types to limit': ['node--nothing', 'node--log comment--*'], 'Newest of node--log': ['0', 'many', '20'],
      'File of requests': [folder, join(folder, 'as-account.txt'), join(folder, 'requests.txt')], 'Path to record': ['stores', '/api/stores?a=1,2'], 'Another path': '',
      'Name of the snapshot': ['a-${NAME}', 'mine'],
    })
    expect(code, text).toBe(0)
    expect(config).toMatchObject({
      name: 'mine', sanitize: { users: { keep: 'all', anonymise: false }, types: { 'contact_message--feedback': 'keep' } }, files: { mode: 'placeholder' },
      limits: { 'node--log': { newest: 20 }, 'comment--*': { newest: 500 } }, requests: join(folder, 'requests.txt'), routes: ['/api/stores?a=1,2'],
    })
    for (const said of ['node--page is not one of contact_message--feedback.', 'The site has no type node--nothing.', 'A limit is a whole number from 1 on.', 'not known until the site is read', 'that can be read.', 'asks as an account', 'A path starts with a slash', 'An answer cannot hold `${`']) expect(text).toContain(said)
  })

  it('keeps to the rules when a warning is not answered with a yes', async () => {
    const { base } = await site(oneLanguage(types))
    const { config } = await init(base, { 'Accounts to keep': 'all', 'Replace their names': 'no', 'Types to keep': 'contact_message--feedback' })
    expect(config).not.toHaveProperty('sanitize')
    expect((await init(base, { 'Accounts to keep': 'none' })).config).toMatchObject({ sanitize: { users: { keep: 'none' } } })
  })

  it('goes to a folder and not to a file', async () => {
    const { base } = await site(oneLanguage(['node--page']))
    const dir = mkdtempSync(join(tmpdir(), 'folder-'))
    writeFileSync(join(dir, 'file'), '')
    mkdirSync(join(dir, 'folder'))
    const { text, config } = await init(base, { 'Folder to write': [join(dir, 'file'), join(dir, 'folder')] })
    expect(text).toContain('file is not a folder.')
    expect(config).toMatchObject({ out: join(dir, 'folder') })
    // The name is the default for the folder.
    const byDefault = await init(base, { 'Name of the snapshot': join(dir, 'file'), 'Folder to write': ['', join(dir, 'folder')] })
    expect(byDefault.text).toContain('file is not a folder.')
    expect(byDefault.config).toMatchObject({ out: join(dir, 'folder') })
  })
})

it('reads the site politely: it asks for each URL once', async () => {
  const { base, seen } = await site({ ...twoLanguages(['node--page']), '/': inLanguage('en', { body: '' }) })
  const { text } = await init(base, { 'Go on': 'yes' })
  const sent = Number(/`init` sent (\d+) GET/.exec(text)![1])
  const own = lines(seen).slice(0, sent)
  expect(new Set(own).size).toBe(sent)
})
