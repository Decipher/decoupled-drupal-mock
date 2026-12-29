/** The `pack` command: which files a package has, what it refuses, and that the engine takes the package as a preset. */

import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { loadDump } from 'decoupled-drupal-mock/node'
import { startMock } from 'decoupled-drupal-mock/testing'
import { rangeFrom, READS_RULES_FROM } from '../src/pack/engine'
import { engineRange } from '../src/version'
import { finished, runOn } from './finished'
import type { Files } from './finished'
import { recordSiteOf, resource, row, withDrafts } from './sanitize-site'
import type { Site } from './sanitize-site'
import { closeServers } from './serve'

afterEach(closeServers)

const umami = fileURLToPath(new URL('../../../presets/umami/dump', import.meta.url))
const engine = fileURLToPath(new URL('../../engine', import.meta.url))
/** The version of the tool, which a package asks for an engine from. */
const { version: toolVersion } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }

const SANITIZED = { tool: { name: 't', version: '1' }, access: 'visitor', readOnly: true, sanitize: { sanitized: true, profile: 'default' }, files: 'bundle', limits: {}, lacks: [] }
const BODIES = { 'index/en.json.gz': { links: {} }, 'files/a.png': 'image' }
const READS = { 'reads.json.gz': [] }
const NAME = '--name=@acme/site'
/** Files that npm leaves out of any package, whatever its package.json lists. */
const UNPACKABLE = ['files/a.orig', 'files/.DS_Store', 'files/x/.gitignore', 'files/a*b.png', 'files/.lock-wscript', 'files/x/.Lock-Wscript', 'files/.wafpickle-7', 'files/build/config.gypi', 'files/x/archived-packages/a.png']
/** Files with names close to those, which npm packs. */
const PACKABLE = ['files/lock-wscript', 'files/.lock-wscript.txt', 'files/config.gypi', 'files/build/a.png', 'files/archived-packages', 'files/a.swp', 'files/x/package-lock.json', 'files/node_modules/a.png']

/** A sanitized snapshot, with keys over the ones of its manifest. */
const snapshot = (manifest: Files = {}, recordings: Files = {}, beside?: string): string => finished(BODIES, { snapshot: SANITIZED, ...manifest }, recordings, beside)
/** Writes a report beside a snapshot. */
const report = (folder: string): void => {
  mkdirSync(`${folder}.report`)
  for (const file of ['report.md', 'report.json', 'notes.txt']) writeFileSync(join(`${folder}.report`, file), 'report')
}
/** Every file below a folder, by its path there. */
const listed = (folder: string): string[] => readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => !entry.isDirectory()).map((entry) => join(entry.parentPath, entry.name).slice(folder.length + 1)).sort()
const manifestIn = (folder: string) => JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')) as Record<string, unknown>
const GENERATED = ['README.md', 'bin.js', 'index.d.ts', 'index.js', 'package.json']
const HELD = ['dump/files/a.png', 'dump/index/en.json.gz', 'dump/manifest.json']
const sorted = (...files: string[]): string[] => files.sort()

describe('the pack command', () => {
  it('writes the snapshot and the generated files beside it, and leaves the snapshot as it was', async () => {
    const folder = snapshot({}, READS)
    report(folder)
    writeFileSync(join(folder, '..', 'snapshot.config.json'), '{"site":"https://hush.test"}')
    const before = listed(dirname(folder))
    const { code, out, err } = await runOn('pack', folder, NAME)
    expect({ code, err }).toEqual({ code: 0, err: [] })
    expect(listed(`${folder}.package`)).toEqual(sorted(...GENERATED, ...HELD))
    expect(listed(dirname(folder)).filter((file) => !file.startsWith('dump.package/'))).toEqual(before)
    for (const file of HELD) expect(readFileSync(join(`${folder}.package`, file))).toEqual(readFileSync(join(folder, file.slice('dump/'.length))))
    expect(out[0]).toBe(`Wrote @acme/site 2026.1.1 to ${folder}.package. Files of the snapshot in it: 3.`)
    expect(out).toContain('It is private, so `npm publish` refuses it. Give --registry=<url> to publish it to a registry of your own.')
  })

  it('writes a package.json that npm refuses to publish, with the engine as a peer', async () => {
    const folder = snapshot()
    await runOn('pack', folder, NAME)
    expect(manifestIn(`${folder}.package`)).toEqual({
      name: '@acme/site',
      version: '2026.1.1',
      private: true,
      description: 'A snapshot of a Drupal site for decoupled-drupal-mock, recorded on 2026-01-01.',
      keywords: ['drupal', 'decoupled', 'jsonapi', 'mock', 'testing', 'fixtures'],
      type: 'module',
      bin: 'bin.js',
      exports: { '.': { types: './index.d.ts', import: './index.js' }, './package.json': './package.json' },
      files: ['bin.js', 'index.js', 'index.d.ts', 'dump'],
      peerDependencies: { 'decoupled-drupal-mock': `^${toolVersion}` },
      license: 'UNLICENSED',
      engines: { node: '>=16' },
    })
  })

  it('takes the date of the snapshot as YYYY.M.D for a version, or the one it is given', async () => {
    const weekly = snapshot({ built: '2027-03-04T23:59:59.000Z' })
    await runOn('pack', weekly, NAME)
    expect(manifestIn(`${weekly}.package`).version).toBe('2027.3.4')
    for (const words of [['--version', '1.2.3-beta.1'], ['--version=1.2.3-beta.1']]) {
      const folder = snapshot()
      expect((await runOn('pack', folder, '--name', '@acme/site', ...words)).code).toBe(0)
      expect(manifestIn(`${folder}.package`).version).toBe('1.2.3-beta.1')
    }
    const undated = snapshot({ built: 'hush' })
    expect(await runOn('pack', undated, NAME)).toMatchObject({ code: 1, err: ['The manifest has no date to take a version from. Give one, as --version=<version>.'] })
    expect((await runOn('pack', undated, NAME, '--version=1.0.0')).code).toBe(0)
    expect(manifestIn(`${undated}.package`).description).toBe('A snapshot of a Drupal site for decoupled-drupal-mock.')
  })

  it('names the registry instead of being private, for the scope too, as npm goes by that one first', async () => {
    const folder = snapshot()
    const { out } = await runOn('pack', folder, NAME, '--registry', 'https://npm.acme.test/api')
    const manifest = manifestIn(`${folder}.package`)
    expect(manifest).not.toHaveProperty('private')
    expect(manifest.publishConfig).toEqual({ registry: 'https://npm.acme.test/api', '@acme:registry': 'https://npm.acme.test/api' })
    expect(out).toContain('`npm publish` in that folder sends it to https://npm.acme.test/api.')
  })

  it.each(['https://registry.npmjs.org', 'http://REGISTRY.npmjs.org./', 'https://www.npmjs.com/x', 'https://registry.yarnpkg.com/'])('refuses the public registry %s', async (registry) => {
    const folder = snapshot()
    const { code, err } = await runOn('pack', folder, NAME, `--registry=${registry}`)
    expect({ code, err }).toEqual({ code: 4, err: ['--registry is the public npm registry, where anybody could read the snapshot. Name a registry of your own.'] })
    expect(existsSync(`${folder}.package`)).toBe(false)
  })

  it.each([
    [[], '`pack` needs --name=<@scope/name>, the name of the package.'],
    [['--name=site'], '--name must have a scope, as @scope/name in lower case. A scope can be kept to your own registry.'],
    [['--name=@Acme/site'], '--name must have a scope, as @scope/name in lower case. A scope can be kept to your own registry.'],
    [['--name=@acme/site/../x'], '--name must have a scope, as @scope/name in lower case. A scope can be kept to your own registry.'],
    [[NAME, '--version=1.02.3'], '--version must be a version as npm takes it, such as 1.2.3 or 2027.3.4.'],
    [[NAME, '--version=next'], '--version must be a version as npm takes it, such as 1.2.3 or 2027.3.4.'],
    ...['9007199254740992.0.0', '1.9007199254740992.0', `1.0.0-${'a'.repeat(251)}`, `1.0.0+${'a'.repeat(251)}`].map((version): [string[], string] => [[NAME, `--version=${version}`], '--version must be a version as npm takes it, such as 1.2.3 or 2027.3.4.']),
    [[NAME, '--registry=npm.acme.test'], '--registry must be a full address, such as https://npm.example.org, without a password or a query.'],
    [[NAME, '--registry=ftp://npm.acme.test'], '--registry must be a full address, such as https://npm.example.org, without a password or a query.'],
    [[NAME, '--registry=https://me:hush@npm.acme.test'], '--registry must be a full address, such as https://npm.example.org, without a password or a query.'],
    [[NAME, '--registry=https://npm.acme.test/?token=hush'], '--registry must be a full address, such as https://npm.example.org, without a password or a query.'],
  ])('exits 1 for %j and writes nothing', async (words, message) => {
    const folder = snapshot()
    const { code, err } = await runOn('pack', folder, ...words)
    expect({ code, message: err[0] }).toEqual({ code: 1, message })
    expect(existsSync(`${folder}.package`)).toBe(false)
  })

  it.each([
    [['pack'], '`pack` needs a snapshot.'],
    [['pack', 'a', 'b'], '`pack` takes one snapshot, and 2 were given.'],
    [['pack', 'a', '--version'], 'The option --version needs a value, as --version=<version>.'],
    [['pack', 'a', '--name', 'site'], 'The option --name needs a value, as --name=<@scope/name>.'],
    [['pack', 'a', '--out'], 'The option --out needs a value, as --out=<value>.'],
  ])('exits 1 for the command line %j', async (argv, message) => {
    expect(await runOn(...argv)).toMatchObject({ code: 1, out: [], err: [message, expect.stringContaining('Usage:')] })
  })
})

describe('a snapshot that is not sanitized', () => {
  it.each<[string, Files | undefined, string]>([
    ['says so', { ...SANITIZED, sanitize: { sanitized: false, profile: 'off' } }, 'was recorded with sanitizing off'],
    ['does not say how it was made, as a preset', undefined, 'does not say that it was sanitized'],
    ['says something else', { sanitize: { sanitized: 'yes' } }, 'does not say that it was sanitized'],
  ])('is refused with 4 when it %s, unless that is allowed', async (_, block, why) => {
    const folder = finished(BODIES, block ? { snapshot: block } : {})
    const { code, out, err } = await runOn('pack', folder, NAME)
    expect({ code, out }).toEqual({ code: 4, out: [] })
    expect(err).toEqual([`${folder} ${why}, so it can hold the site's private data. Give --allow-unsanitized to pack it all the same.`])
    expect(existsSync(`${folder}.package`)).toBe(false)
    expect((await runOn('pack', folder, NAME, '--allow-unsanitized')).code).toBe(0)
    expect(readFileSync(join(`${folder}.package`, 'README.md'), 'utf8')).toContain("**It is not sanitized.** It can hold the site's private data")
  })

  it('is what a preset is', async () => {
    const out = join(mkdtempSync(join(tmpdir(), 'pack-')), 'package')
    expect(await runOn('pack', umami, NAME, `--out=${out}`)).toMatchObject({ code: 4, err: [expect.stringContaining('--allow-unsanitized')] })
    expect(existsSync(out)).toBe(false)
  })
})

describe('what a package holds', () => {
  it('has the recorded requests and the report when they are asked for, and nothing else beside them', async () => {
    for (const beside of ['dump.oracle', 'oracle', 'elsewhere']) {
      const folder = snapshot({}, READS, beside)
      report(folder)
      writeFileSync(join(folder, '..', beside, '.env'), 'SECRET=hush')
      expect((await runOn('pack', folder, NAME, '--with-recordings', '--with-report')).code).toBe(0)
      expect(listed(`${folder}.package`)).toEqual(sorted(...GENERATED, ...HELD, 'oracle/reads.json.gz', 'report/report.json', 'report/report.md'))
      expect(manifestIn(`${folder}.package`).files).toEqual(['bin.js', 'index.js', 'index.d.ts', 'dump', 'oracle', 'report'])
    }
  })

  it('exits 1 when what was asked for is not there', async () => {
    expect(await runOn('pack', snapshot(), NAME, '--with-recordings')).toMatchObject({ code: 1, err: [expect.stringMatching(/ has no recorded requests to pack\. Leave out --with-recordings\.$/)] })
    const lost = snapshot({}, READS)
    rmSync(`${lost}.oracle`, { recursive: true })
    expect(await runOn('pack', lost, NAME, '--with-recordings')).toMatchObject({ code: 1, err: [expect.stringMatching(/^The recorded requests of .* cannot be packed\. No reads\.json\.gz with the hash/)] })
    expect(await runOn('pack', lost, NAME, '--with-report')).toMatchObject({ code: 1, err: [expect.stringMatching(/ has no report\.md and report\.json in `dump\.report` beside it\. Leave out --with-report\.$/)] })
  })

  it('leaves out a file the manifest does not list, and says how many', async () => {
    const folder = snapshot()
    writeFileSync(join(folder, '.env'), 'SECRET=hush')
    symlinkSync('/etc/hostname', join(folder, 'link.json'))
    const { code, err } = await runOn('pack', folder, NAME)
    expect({ code, err }).toEqual({ code: 0, err: ['Files left out, as the manifest does not list them: 2.'] })
    expect(listed(`${folder}.package`)).toEqual(sorted(...GENERATED, ...HELD))
  })

  it('refuses a listed file, a folder of them, a manifest, a recording or a report that is a link', async () => {
    const linked = /is a link, and `pack` follows none\. Put the file itself there\.$/
    /** Moves a file or a folder of a snapshot away, and links to it from where it was. */
    const linkTo = (path: string): void => {
      const away = join(mkdtempSync(join(tmpdir(), 'away-')), 'it')
      renameSync(path, away)
      symlinkSync(away, path)
    }
    for (const [name, words] of [['dump/index/en.json.gz', []], ['dump/manifest.json', []], ['dump.oracle', ['--with-recordings']], ['dump.oracle/reads.json.gz', ['--with-recordings']], ['dump.report', ['--with-report']], ['dump.report/report.md', ['--with-report']]] as const) {
      const folder = snapshot({}, READS)
      report(folder)
      linkTo(join(folder, '..', name))
      expect(await runOn('pack', folder, NAME, ...words), name).toMatchObject({ code: 1, out: [], err: [expect.stringMatching(linked)] })
      expect(existsSync(`${folder}.package`)).toBe(false)
    }
    // Some releases of Node do not look below a link when they list a folder, so its files can count as missing.
    const folder = snapshot()
    linkTo(join(folder, 'index'))
    expect(await runOn('pack', folder, NAME)).toMatchObject({ code: 1, out: [], err: [expect.stringMatching(/is a link|lacks 1 of the files/)] })
    expect(existsSync(`${folder}.package`)).toBe(false)
  })

  it('prints no name that has an address, for a file or a recording that is a link', async () => {
    const folder = finished({ ...BODIES, 'files/sam@planted.test.txt': 'x' }, { snapshot: SANITIZED })
    rmSync(join(folder, 'files/sam@planted.test.txt'))
    symlinkSync('/nowhere/at-all', join(folder, 'files/sam@planted.test.txt'))
    expect(await runOn('pack', folder, NAME)).toMatchObject({ code: 1, out: [], err: [`${folder} lacks 1 of the files its manifest lists, so it is no whole snapshot. Get another copy.`] })
    rmSync(join(folder, 'files/sam@planted.test.txt'))
    symlinkSync(folder, join(folder, 'files/sam@planted.test.txt'))
    expect(await runOn('pack', folder, NAME)).toMatchObject({ code: 1, out: [], err: ['files is a link, and `pack` follows none. Put the file itself there.'] })
    const recorded = snapshot({}, { 'sam@planted.test.json': [] })
    renameSync(`${recorded}.oracle/sam@planted.test.json`, join(recorded, '..', 'away.json'))
    symlinkSync(join(recorded, '..', 'away.json'), `${recorded}.oracle/sam@planted.test.json`)
    expect(await runOn('pack', recorded, NAME, '--with-recordings')).toMatchObject({ code: 1, out: [], err: ['a file with an address in its name is a link, and `pack` follows none. Put the file itself there.'] })
  })

  it('refuses a manifest that lists a file outside the snapshot', async () => {
    const folder = snapshot({ files: { '../secret.txt': 'x' } })
    writeFileSync(join(folder, '..', 'secret.txt'), 'hush')
    expect(await runOn('pack', folder, NAME)).toMatchObject({ code: 1, err: [expect.stringContaining('lacks 1 of the files its manifest lists')] })
  })

  it('refuses a file that changed, a snapshot of another format and a name npm leaves out', async () => {
    const changed = snapshot()
    writeFileSync(join(changed, 'files/a.png'), 'other')
    expect(await runOn('pack', changed, NAME)).toMatchObject({ code: 1, err: ['files is not as the manifest lists it, so the snapshot was not packed. Get another copy.'] })
    expect(await runOn('pack', snapshot({ format: 2 }), NAME)).toMatchObject({ code: 1, err: [expect.stringMatching(/ is a snapshot of format 2, and this release packs format 1\. Pack it with the release that recorded it\.$/)] })
    expect((await runOn('pack', snapshot({ format: undefined }), NAME)).code).toBe(0)
    for (const file of UNPACKABLE) {
      const folder = finished({ ...BODIES, [file]: 'x' }, { snapshot: SANITIZED })
      expect(await runOn('pack', folder, NAME)).toMatchObject({ code: 1, err: ['npm leaves 1 of the files out of any package because of its name, and the mock does not load a snapshot that lacks one. Record the site without it, or with `hashNames` on.'] })
    }
  })
})

describe('the tarball npm makes of a package', () => {
  it('has every file of the package, and lacks each one that `pack` refuses for its name', async () => {
    const folder = finished({ ...BODIES, ...Object.fromEntries(PACKABLE.map((file) => [file, 'x'])) }, { snapshot: SANITIZED })
    expect(await runOn('pack', folder, NAME)).toMatchObject({ code: 0, err: [] })
    const whole = listed(`${folder}.package`)
    expect(whole).toEqual(expect.arrayContaining(PACKABLE.map((file) => `dump/${file}`)))
    for (const file of UNPACKABLE) {
      mkdirSync(dirname(join(`${folder}.package/dump`, file)), { recursive: true })
      writeFileSync(join(`${folder}.package/dump`, file), 'x')
    }
    const to = dirname(folder)
    execFileSync('npm', ['pack', '--offline', '--ignore-scripts', '--pack-destination', to], { cwd: `${folder}.package`, env: { ...process.env, npm_config_cache: join(to, 'cache') }, stdio: 'pipe' })
    execFileSync('tar', ['-xzf', join(to, 'acme-site-2026.1.1.tgz'), '-C', to])
    expect(listed(join(to, 'package'))).toEqual(whole)
    expect(Object.keys(loadDump(join(to, 'package/dump')).manifest.files)).toHaveLength(PACKABLE.length + 2)
  }, 30_000)
})

describe('the engine a package asks for', () => {
  it('starts at the version of the tool, whatever range the tool has on its own peer', () => {
    expect(engineRange({ name: 'tool', version: '1.0.0-beta.2' })).toBe('^1.0.0-beta.2')
    expect(engineRange()).toBe(`^${toolVersion}`)
  })

  const RULES = { read: [{ permissions: ['bypass node access'] }], listed: [] }
  /** Packs a snapshot with an access record for each language, and gives the range and what was printed. */
  const asked = async (access: Files, tool: unknown = SANITIZED.tool) => {
    const folder = finished({ ...BODIES, ...access }, { snapshot: { ...SANITIZED, tool } })
    const { code, out } = await runOn('pack', folder, NAME)
    expect(code).toBe(0)
    const { peerDependencies } = manifestIn(`${folder}.package`) as { peerDependencies: Record<string, string> }
    expect(readFileSync(join(`${folder}.package`, 'README.md'), 'utf8')).toContain(`"decoupled-drupal-mock@${peerDependencies['decoupled-drupal-mock']}"`)
    return { range: peerDependencies['decoupled-drupal-mock'], out }
  }

  it('is one that knows the reading rules, when a type of any language has them', async () => {
    const { range, out } = await asked({ 'access/en.json.gz': { 'node--page': { status: 200 } }, 'access/es.json.gz': { 'node--page': { status: 200, unpublished: RULES } } })
    expect(range).toBe(`^${READS_RULES_FROM}`)
    expect(out).toContain('It has rules for who reads unpublished content. An earlier engine ignores them, and would show that content to every account that signs in.')
  })

  it('is that one for what `record` writes of a site with drafts', async () => {
    const page = (id: string, nid: number, status: boolean) => resource('node--page', id, { drupal_internal__nid: nid, title: `Page ${nid}`, status })
    const site: Site = { types: { 'node--page': [row('node--page', 'a', { drupal_internal__nid: 1, title: 'Page 1', status: true }), { resource: page('b', 2, false), visitor: 'none' }] } }
    for (const [visitor, from] of [[false, READS_RULES_FROM], [true, toolVersion]] as const) {
      const { code, folder } = await recordSiteOf(site, withDrafts(), { visitor })
      expect(code).toBe(0)
      expect((await runOn('pack', join(folder, 'dump'), NAME)).code).toBe(0)
      expect(manifestIn(join(folder, 'dump.package')).peerDependencies).toEqual({ 'decoupled-drupal-mock': `^${from}` })
    }
  })

  it('is one of the version of the tool or a later one, when no type has rules', async () => {
    for (const access of [{}, { 'access/en.json.gz': { 'node--page': { status: 200, ids: ['unpublished'], gaps: { a: 1 } }, 'node--none': null } }]) {
      const { range, out } = await asked(access)
      expect(range).toBe(`^${toolVersion}`)
      expect(out.join()).not.toContain('rules')
    }
  })

  const WITH_RULES = { 'access/en.json.gz': { 'node--page': { unpublished: RULES } } }
  const BY_TOOL = 'the version of this tool'
  const BY_RECORDER = 'the version of the tool that recorded the snapshot'
  const BY_RULES = 'the first version that knows its rules for who reads unpublished content'

  it.each<[string, Files, unknown, string, string]>([
    ['the tool that packs it', {}, { name: 'decoupled-drupal-mock-snapshot', version: '1.0.0-alpha.1' }, toolVersion, BY_TOOL],
    ['the tool that packs it, when the recorder is as old', {}, { name: 'decoupled-drupal-mock-snapshot', version: toolVersion }, toolVersion, BY_TOOL],
    ['a later tool that recorded it', {}, { name: 'decoupled-drupal-mock-snapshot', version: '9.0.0-alpha.10' }, '9.0.0-alpha.10', BY_RECORDER],
    ['a later tool under its earlier name', {}, { name: 'decoupled-drupal-mock-build', version: '9.0.0' }, '9.0.0', BY_RECORDER],
    ['a later tool with the longest version npm takes', {}, { name: 'decoupled-drupal-mock-snapshot', version: `9.0.0-${'a'.repeat(250)}` }, `9.0.0-${'a'.repeat(250)}`, BY_RECORDER],
    ['a later tool, without the build in its version', {}, { name: 'decoupled-drupal-mock-snapshot', version: '9.0.0+build-1' }, '9.0.0', BY_RECORDER],
    ['the rules', WITH_RULES, { name: 'decoupled-drupal-mock-snapshot', version: '1.0.0-alpha.1' }, READS_RULES_FROM, BY_RULES],
    ['a tool that is later than the rules', WITH_RULES, { name: 'decoupled-drupal-mock-snapshot', version: '9.0.0' }, '9.0.0', BY_RECORDER],
  ])('starts at the latest of the three, and `pack` says which it was: %s', async (_, access, tool, from, why) => {
    const { range, out } = await asked(access, tool)
    expect(range).toBe(`^${from}`)
    expect(out).toContain(`It asks for decoupled-drupal-mock ^${from}. That is ${why}.`)
  })

  it.each<[unknown]>([
    [null], ['9.0.0'], [{}], [{ version: '9.0.0' }], [{ name: 'other', version: '9.0.0' }],
    ...[undefined, null, 9, '', '9', 'v9.0.0', '9.0', '9.0.0-', '^9.0.0', '9.0.0 || *', ['9.0.0'], '9007199254740992.0.0', '9007199254740991.0.0', `9.0.0-${'a'.repeat(251)}`].map((version): [unknown] => [{ name: 'decoupled-drupal-mock-snapshot', version }]),
  ])('takes nothing from a manifest whose tool is %j', async (tool) => {
    const { range, out } = await asked({}, tool)
    expect(range).toBe(`^${toolVersion}`)
    expect(out).toContain(`It asks for decoupled-drupal-mock ^${toolVersion}. That is ${BY_TOOL}.`)
  })

  it('takes nothing from a manifest that does not say how it was made', async () => {
    const folder = finished(BODIES)
    expect((await runOn('pack', folder, NAME, '--allow-unsanitized')).code).toBe(0)
    expect(manifestIn(`${folder}.package`).peerDependencies).toEqual({ 'decoupled-drupal-mock': `^${toolVersion}` })
  })

  it('is not guessed when an access record cannot be read', async () => {
    const folder = finished({ ...BODIES, 'access/en.json': 'hush' }, { snapshot: SANITIZED })
    expect(await runOn('pack', folder, NAME)).toMatchObject({ code: 1, out: [], err: ['access/en.json cannot be read, so the snapshot was not packed. Record it again, or get another copy.'] })
  })

  it.each([
    ['1.0.0-alpha.7', '1.0.0-alpha.8', '1.0.0-alpha.8'],
    ['1.0.0-alpha.10', '1.0.0-alpha.8', '1.0.0-alpha.10'],
    ['1.0.0-alpha.7', '1.0.0-alpha.10', '1.0.0-alpha.10'],
    ['1.0.0-alpha.10', '1.0.0-alpha.7', '1.0.0-alpha.10'],
    ['1.0.0-alpha.8', '1.0.0-alpha.8', '1.0.0-alpha.8'],
    ['1.0.0-beta.0', '1.0.0-alpha.8', '1.0.0-beta.0'],
    ['1.0.0-alpha.8', '1.0.0-beta.0', '1.0.0-beta.0'],
    ['1.0.0-alpha', '1.0.0-alpha.8', '1.0.0-alpha.8'],
    ['1.0.0', '1.0.0-alpha.8', '1.0.0'],
    ['1.0.0-alpha.8', '1.0.0', '1.0.0'],
    ['1.2.0', '1.10.0', '1.10.0'],
    ['2.0.0', '1.10.0', '2.0.0'],
  ])('is the later of ^%s and %s', (range, needed, expected) => {
    expect(rangeFrom(`^${range}`, needed)).toBe(`^${expected}`)
  })
})

describe('the folder of a package', () => {
  it('is the one of --out, which may be there when it is empty', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pack-'))
    expect((await runOn('pack', snapshot(), NAME, `--out=${dir}`)).code).toBe(0)
    expect(listed(dir)).toEqual(sorted(...GENERATED, ...HELD))
    expect(statSync(join(dir, 'bin.js')).mode & 0o111).toBe(0o111)
    const below = join(mkdtempSync(join(tmpdir(), 'pack-')), 'a/b')
    expect((await runOn('pack', snapshot(), NAME, `--out=${below}`)).code).toBe(0)
    expect(readdirSync(dirname(below))).toEqual(['b'])
  })

  it('may be a link to an empty folder, which then gets the files', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pack-'))
    mkdirSync(join(dir, 'disk/target'), { recursive: true })
    symlinkSync(join(dir, 'disk/target'), join(dir, 'link'))
    const { code, out, err } = await runOn('pack', snapshot(), NAME, `--out=${join(dir, 'link')}`)
    expect({ code, err }).toEqual({ code: 0, err: [] })
    expect(out[0]).toContain(` to ${join(dir, 'link')}.`)
    expect(listed(join(dir, 'disk'))).toEqual(sorted(...GENERATED, ...HELD).map((file) => `target/${file}`))
    expect(lstatSync(join(dir, 'link')).isSymbolicLink()).toBe(true)
  })

  it('is refused when something is in it, or when it is in the snapshot', async () => {
    const folder = snapshot()
    await runOn('pack', folder, NAME)
    const before = listed(`${folder}.package`)
    expect(await runOn('pack', folder, NAME, '--version=9.0.0')).toMatchObject({ code: 1, err: [`${folder}.package is there already and is not empty. Remove it, or give another folder as --out=<folder>.`] })
    expect(listed(`${folder}.package`)).toEqual(before)
    for (const out of [folder, join(folder, 'package'), join(folder, 'a/b')]) expect(await runOn('pack', folder, NAME, `--out=${out}`)).toMatchObject({ code: 1, err: ['--out is in the snapshot itself. Give a folder outside it.'] })
    const file = join(dirname(folder), 'file')
    writeFileSync(file, '')
    expect((await runOn('pack', folder, NAME, `--out=${file}`)).code).toBe(1)
    expect(readFileSync(file, 'utf8')).toBe('')
  })

  it('may be named as a snapshot whose name ends as a partial folder, which stays', async () => {
    const folder = snapshot()
    const source = join(dirname(folder), 'site.ddm-partial')
    renameSync(folder, source)
    const before = listed(source)
    expect((await runOn('pack', source, NAME, `--out=${join(dirname(folder), 'site')}`)).code).toBe(0)
    expect(listed(source)).toEqual(before)
  })

  it('is not left half written', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pack-'))
    writeFileSync(join(dir, 'file'), '')
    expect((await runOn('pack', snapshot(), NAME, `--out=${join(dir, 'file/package')}`)).code).toBe(1)
    expect(readdirSync(dir)).toEqual(['file'])
  })
})

describe('the README of a package', () => {
  const readme = async (manifest: Files, ...words: string[]): Promise<string> => {
    const folder = snapshot(manifest, READS)
    expect((await runOn('pack', folder, NAME, ...words)).code).toBe(0)
    return readFileSync(join(`${folder}.package`, 'README.md'), 'utf8')
  }

  it('says how to run it and what was done to it, and names no site', async () => {
    const text = await readme({ preset: 'hush' })
    expect(text).toContain(`npm install --save-dev "decoupled-drupal-mock@^${toolVersion}" @acme/site`)
    expect(text).toContain('npx @acme/site --port 3005')
    expect(text).toContain('It was sanitized with the default profile')
    expect(text).toContain('| Read as | A visitor |')
    expect(text).toContain('| Drupal | 11.5.1 |')
    expect(text).not.toMatch(/hush|drupal\.invalid|verify/)
  })

  it('says when it was read as an administrator, and how to replay the recorded requests it has', async () => {
    const text = await readme({ snapshot: { ...SANITIZED, access: 'administrator' }, drupal: { core: 'unknown' } }, '--with-recordings')
    expect(text).toContain('| Read as | An administrator, so it can hold content that a visitor does not get |')
    expect(text).not.toContain('| Drupal |')
    expect(text).toMatch(/npx decoupled-drupal-mock-snapshot\S* verify node_modules\/@acme\/site\/dump/)
  })
})

describe('a package that is installed', () => {
  /** Installs a package and the engine by hand, as npm lays them out. */
  const install = (folder: string): string => {
    const project = mkdtempSync(join(tmpdir(), 'project-'))
    const modules = join(project, 'node_modules')
    mkdirSync(join(modules, '@acme'), { recursive: true })
    cpSync(folder, join(modules, '@acme/site'), { recursive: true })
    symlinkSync(engine, join(modules, 'decoupled-drupal-mock'))
    return project
  }

  it('is found by its name, loads the snapshot, prints its usage and has requests to replay', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'pack-'))
    expect((await runOn('pack', umami, NAME, '--allow-unsanitized', '--with-recordings', `--out=${folder}`)).code).toBe(0)
    const project = install(folder)
    const installed = join(project, 'node_modules/@acme/site')
    expect(execFileSync(process.execPath, [join(installed, 'bin.js'), '--help'], { cwd: project, encoding: 'utf8' })).toMatch(/^Usage: @acme\/site \[serve\]/)
    const { default: load } = await import(/* @vite-ignore */ pathToFileURL(join(installed, 'index.js')).href) as { default: () => { manifest: { preset: string } } }
    expect(load().manifest.preset).toBe('umami')
    const { code, out } = await runOn('verify', join(installed, 'dump'))
    expect({ code, second: out[1] }).toEqual({ code: 0, second: out[0]!.replace('Recorded requests', 'Answered as the site did') })
    const cwd = process.cwd()
    process.chdir(project)
    try {
      const mock = await startMock('@acme/site')
      expect((await fetch(`${mock.url}/jsonapi`)).status).toBe(200)
      await mock.close()
    } finally {
      process.chdir(cwd)
    }
  })
})
