import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { ConfigError } from '../src/exit'
import { SiteError } from '../src/site/errors'
import { createSnapshot, withdrawManifest } from '../src/write/snapshot'
import type { SnapshotHashes, SnapshotWriter } from '../src/write/snapshot'
import type { Manifest } from 'decoupled-drupal-mock'

const directory = (): string => join(mkdtempSync(join(tmpdir(), 'snapshot-')), 'dump')
const relink = (text: string): string => text.replaceAll('http://site.test', 'https://drupal.invalid')
const text = (...path: string[]): string => readFileSync(join(...path), 'utf8')
const unzipped = (...path: string[]): unknown => JSON.parse(gunzipSync(readFileSync(join(...path))).toString('utf8'))
const hash = (...path: string[]): string => createHash('sha256').update(readFileSync(join(...path))).digest('hex')
const manifestOf = ({ files, oracleFiles }: SnapshotHashes): Manifest => ({ preset: 't', format: 1, drupal: { core: '11', profile: 'x', modules: {} }, built: '2026-01-01T00:00:00.000Z', origin: 'https://drupal.invalid', languages: { en: '' }, defaultLanguage: 'en', files, oracle: oracleFiles })

/** Every path below a folder with what is in it, and the time a file was last changed. */
const contents = (folder: string): Record<string, string> => Object.fromEntries((readdirSync(folder, { recursive: true }) as string[]).sort().map((path) => {
  const at = join(folder, path)
  return [path, statSync(at).isFile() ? `${hash(at)} ${statSync(at).mtimeMs}` : 'folder']
}))
/** The files in a folder. */
const filesIn = (folder: string): string[] => Object.entries(contents(folder)).filter(([, value]) => value !== 'folder').map(([path]) => path)
/** Writes a build of these files, each with a body of its own. */
const build = (out: string, files: string[], oracle: string[] = []): Manifest => {
  const snapshot = createSnapshot({ out, relink })
  for (const file of files) snapshot.write(file, { file })
  for (const file of oracle) snapshot.recordOracle(file, [{ file }])
  return snapshot.finish(manifestOf)
}

describe('the snapshot writer', () => {
  it.each(['../outside.txt', 'files/../../outside.txt', '/outside.txt', 'resources/en/a/../../../../outside.json.gz'])('keeps no file outside its folder, such as %s, and does not name it', (file) => {
    const out = directory()
    const { write, writeBytes, recordOracle, finish } = createSnapshot({ out, relink })
    for (const keep of [() => { write(file, {}) }, () => { writeBytes(file, Buffer.from('x')) }, () => { recordOracle(file, {}) }]) {
      expect(keep).toThrow(SiteError)
      expect(keep).not.toThrow('outside.')
    }
    finish(manifestOf)
    expect(Object.keys(contents(dirname(out))).filter((path) => path.includes('outside'))).toEqual([])
  })

  it('writes JSON with its origin rewritten, gzipped by its name, and hashes what is on disk', () => {
    const out = directory()
    const { write, finish } = createSnapshot({ out, relink })
    write('index/en.json', { href: 'http://site.test/jsonapi' })
    write('resources/en/node--page.json.gz', [{ href: 'http://site.test/node/1' }])
    const { files } = finish(manifestOf)
    expect(text(out, 'index/en.json')).toBe('{"href":"https://drupal.invalid/jsonapi"}')
    expect(unzipped(out, 'resources/en/node--page.json.gz')).toEqual([{ href: 'https://drupal.invalid/node/1' }])
    expect(files).toEqual({ 'index/en.json': hash(out, 'index/en.json'), 'resources/en/node--page.json.gz': hash(out, 'resources/en/node--page.json.gz') })
  })

  it('holds what a revision gives in place of each JSON body, and leaves out a file it gives nothing for', () => {
    const out = directory()
    const { write, writeBytes, recordOracle, revise, finish } = createSnapshot({ out, relink })
    write('a.json', { a: 1 })
    write('b.json', { b: 1 })
    writeBytes('files/c.txt', Buffer.from('c'))
    recordOracle('reads.json.gz', [1])
    const given: string[] = []
    revise((file, body) => {
      given.push(file)
      return file === 'b.json' ? undefined : { was: body }
    })
    const { files } = finish(manifestOf)
    expect(given).toEqual(['a.json', 'b.json', 'reads.json.gz'])
    expect(Object.keys(files)).toEqual(['a.json', 'files/c.txt'])
    expect(text(out, 'a.json')).toBe('{"was":{"a":1}}')
    expect(unzipped(`${out}.oracle`, 'reads.json.gz')).toEqual({ was: [1] })
  })

  it('writes bytes as they are', () => {
    const out = directory()
    const { writeBytes, finish } = createSnapshot({ out, relink })
    writeBytes('files/a/b.txt', Buffer.from('http://site.test'))
    const { files } = finish(manifestOf)
    expect(text(out, 'files/a/b.txt')).toBe('http://site.test')
    expect(files).toEqual({ 'files/a/b.txt': hash(out, 'files/a/b.txt') })
  })

  it('keeps an oracle recording beside the dump, with its tokens masked, and out of the dump\'s files', () => {
    const out = directory()
    const { recordOracle, finish } = createSnapshot({ out: `${out}/`, relink })
    recordOracle('reads.json.gz', [{ access_token: 'a', refresh_token: 'b', csrf_token: 'c', logout_token: 'd', expires_in: 300, href: 'http://site.test/' }])
    const { files, oracle } = finish(manifestOf)
    expect(unzipped(`${out}.oracle`, 'reads.json.gz')).toEqual([{ access_token: '<token>', refresh_token: '<token>', csrf_token: '<token>', logout_token: '<token>', expires_in: 300, href: 'https://drupal.invalid/' }])
    expect(oracle).toEqual({ 'reads.json.gz': hash(`${out}.oracle`, 'reads.json.gz') })
    expect(files).toEqual({})
  })

  it('removes the oracle recordings of an earlier build from the directory it is given, and nothing else there', () => {
    const out = directory()
    const oracleOut = `${out}-evidence`
    mkdirSync(oracleOut)
    for (const file of ['reads.json.gz', 'writes.json.gz', 'graphql.json.gz', 'notes.txt']) writeFileSync(join(oracleOut, file), '')
    createSnapshot({ out, oracleOut: `${oracleOut}/`, relink }).finish(manifestOf)
    expect(filesIn(oracleOut)).toEqual(['notes.txt'])
  })

  it('writes nothing until it is finished, and then leaves nothing beside the build', () => {
    const out = directory()
    const { write, recordOracle, finish } = createSnapshot({ out, relink })
    write('index/en.json', {})
    recordOracle('reads.json.gz', [])
    expect(readdirSync(dirname(out))).toEqual([])
    const manifest = finish(manifestOf)
    expect(text(out, 'manifest.json')).toBe(JSON.stringify(manifest, null, 2))
    expect(filesIn(dirname(out))).toEqual(['dump.oracle/reads.json.gz', 'dump/index/en.json', 'dump/manifest.json'])
    expect(readdirSync(dirname(out)).sort()).toEqual(['dump', 'dump.oracle'])
  })

  it('removes what the earlier build has and this one does not, and leaves a file neither wrote', () => {
    const out = directory()
    build(out, ['old.json', 'both.json'], ['reads.json.gz', 'writes.json.gz'])
    writeFileSync(join(out, 'README.md'), 'mine')
    build(out, ['both.json', 'new.json'], ['reads.json.gz'])
    expect(filesIn(out)).toEqual(['README.md', 'both.json', 'manifest.json', 'new.json'])
    expect(filesIn(`${out}.oracle`)).toEqual(['reads.json.gz'])
  })

  it('puts a folder where the earlier build had a file', () => {
    const out = directory()
    build(out, ['files/a'])
    build(out, ['files/a/b'])
    expect(filesIn(out)).toEqual(['files/a/b', 'manifest.json'])
  })
})

describe('an earlier build', () => {
  /** An earlier build with an oracle, and what is in its folder and beside it. */
  const earlier = () => {
    const out = directory()
    build(out, ['index/en.json', 'old.json'], ['reads.json.gz', 'writes.json.gz'])
    writeFileSync(join(out, 'README.md'), 'mine')
    return { out, before: contents(dirname(out)), now: () => contents(dirname(out)) }
  }

  it('is as it was when a recording stops before it is finished', () => {
    const { out, before, now } = earlier()
    const { write, recordOracle } = createSnapshot({ out, relink })
    write('index/en.json', { changed: true })
    recordOracle('reads.json.gz', [])
    expect(now()).toEqual(before)
  })

  it.each<[string, (snapshot: SnapshotWriter) => unknown]>([
    ['a body cannot be written as JSON', (snapshot) => { snapshot.write('z.json', { n: 1n }); return snapshot.finish(manifestOf) }],
    ['the manifest cannot be made', (snapshot) => snapshot.finish(() => { throw new Error('no manifest') })],
  ])('is as it was when %s', (_, stop) => {
    const { out, before, now } = earlier()
    const snapshot = createSnapshot({ out, relink })
    snapshot.write('index/en.json', { changed: true })
    expect(() => stop(snapshot)).toThrow()
    expect(now()).toEqual(before)
  })

  it('is put back when a new file cannot be put in place', () => {
    const { out } = earlier()
    // A folder nobody listed is in the way of a file, and files were moved before that is found.
    mkdirSync(join(out, 'taken.json/mine'), { recursive: true })
    const before = contents(dirname(out))
    expect(() => build(out, ['index/en.json', 'added/new.json', 'taken.json'], ['reads.json.gz'])).toThrow(/EISDIR|ENOTEMPTY|EEXIST|EPERM/)
    expect(contents(dirname(out))).toEqual(before)
  })

  it('leaves no folder of a first build that fails', () => {
    const out = directory()
    mkdirSync(`${out}.oracle/reads.json.gz`, { recursive: true })
    expect(() => build(out, ['index/en.json'], ['reads.json.gz'])).toThrow()
    expect(readdirSync(dirname(out))).toEqual(['dump.oracle'])
  })

  it('is removed by its list when its process was killed or its manifest withdrawn', () => {
    const { out, before } = earlier()
    withdrawManifest({ out })
    expect(text(out, '.unfinished')).toBe('index/en.json\nold.json\n')
    expect(existsSync(join(out, 'manifest.json'))).toBe(false)
    expect(contents(out)['old.json']).toBe(before['dump/old.json'])
    // A second one has no manifest to withdraw, and keeps the list.
    withdrawManifest({ out })
    expect(text(out, '.unfinished')).toBe('index/en.json\nold.json\n')
    // A build that fails while it moves files keeps the list too.
    mkdirSync(join(out, 'taken.json'))
    writeFileSync(join(out, 'taken.json/mine'), '')
    expect(() => build(out, ['taken.json'])).toThrow()
    expect(text(out, '.unfinished')).toBe('index/en.json\nold.json\n')
    build(out, ['new.json'])
    expect(filesIn(out)).toEqual(['README.md', 'manifest.json', 'new.json', 'taken.json/mine'])
  })

  it.each([
    ['../outside.json', 'manifest.json'],
    ['../outside.json', '.unfinished'],
    ['files/../../outside.json', 'manifest.json'],
    ['..', 'manifest.json'],
    ['.', 'manifest.json'],
    ['absolute', 'manifest.json'],
  ])('that lists %s in its %s is refused, and nothing is removed', (listed, list) => {
    const out = directory()
    build(out, ['index/en.json'])
    const outside = join(dirname(out), 'outside.json')
    writeFileSync(outside, 'mine')
    const file = listed === 'absolute' ? outside : listed
    writeFileSync(join(out, list), list === '.unfinished' ? `${file}\n` : JSON.stringify({ files: { 'index/en.json': '', [file]: '' } }))
    const before = contents(dirname(out))
    const refusal = `lists the file ${file}, which is not in that folder`
    expect(() => createSnapshot({ out, relink })).toThrow(ConfigError)
    expect(() => createSnapshot({ out, relink })).toThrow(refusal)
    expect(() => { withdrawManifest({ out }) }).toThrow(refusal)
    expect(contents(dirname(out))).toEqual(before)
  })

  it('whose manifest is not JSON is refused by its name', () => {
    const out = directory()
    build(out, ['index/en.json'])
    writeFileSync(join(out, 'manifest.json'), '{"files": ')
    expect(() => createSnapshot({ out, relink })).toThrow(ConfigError)
    expect(() => createSnapshot({ out, relink })).toThrow(/manifest\.json is not valid JSON/)
  })

  it('may list a file whose name starts with two dots', () => {
    const out = directory()
    build(out, ['..a.json'])
    build(out, [])
    expect(filesIn(out)).toEqual(['manifest.json'])
  })
})

describe('a folder that cannot be written', () => {
  it('stops the build at its start, as it writes at its end', () => {
    const out = directory()
    writeFileSync(join(dirname(out), 'file'), '')
    expect(() => createSnapshot({ out: join(dirname(out), 'file/dump'), relink })).toThrow(/ENOTDIR|EEXIST/)
    expect(() => createSnapshot({ out, oracleOut: join(dirname(out), 'file/oracle'), relink })).toThrow(/ENOTDIR|EEXIST/)
    expect(readdirSync(dirname(out))).toEqual(['file'])
  })
})
