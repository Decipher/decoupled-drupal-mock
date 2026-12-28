import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { createSnapshot } from '../src/write/snapshot'
import type { Manifest } from 'decoupled-drupal-mock'

const directory = (): string => join(mkdtempSync(join(tmpdir(), 'snapshot-')), 'dump')
const relink = (text: string): string => text.replaceAll('http://site.test', 'https://drupal.invalid')
const text = (...path: string[]): string => readFileSync(join(...path), 'utf8')
const unzipped = (...path: string[]): unknown => JSON.parse(gunzipSync(readFileSync(join(...path))).toString('utf8'))
const hash = (...path: string[]): string => createHash('sha256').update(readFileSync(join(...path))).digest('hex')
const manifest = (files: Record<string, string>): Manifest => ({ preset: 't', format: 1, drupal: { core: '11', profile: 'x', modules: {} }, built: '2026-01-01T00:00:00.000Z', origin: 'https://drupal.invalid', languages: { en: '' }, defaultLanguage: 'en', files })

describe('the snapshot writer', () => {
  it('writes JSON with its origin rewritten, gzipped by its name, and hashes what is on disk', () => {
    const out = directory()
    const { write, files } = createSnapshot({ out, relink })
    write('index/en.json', { href: 'http://site.test/jsonapi' })
    write('resources/en/node--page.json.gz', [{ href: 'http://site.test/node/1' }])
    expect(text(out, 'index/en.json')).toBe('{"href":"https://drupal.invalid/jsonapi"}')
    expect(unzipped(out, 'resources/en/node--page.json.gz')).toEqual([{ href: 'https://drupal.invalid/node/1' }])
    expect(files).toEqual({ 'index/en.json': hash(out, 'index/en.json'), 'resources/en/node--page.json.gz': hash(out, 'resources/en/node--page.json.gz') })
  })

  it('writes bytes as they are', () => {
    const out = directory()
    const { writeBytes, files } = createSnapshot({ out, relink })
    writeBytes('files/a/b.txt', Buffer.from('http://site.test'))
    expect(text(out, 'files/a/b.txt')).toBe('http://site.test')
    expect(files).toEqual({ 'files/a/b.txt': hash(out, 'files/a/b.txt') })
  })

  it('keeps an oracle recording beside the dump, with its tokens masked, and out of the dump\'s files', () => {
    const out = directory()
    const { recordOracle, files, oracleFiles } = createSnapshot({ out: `${out}/`, relink })
    recordOracle('reads.json.gz', [{ access_token: 'a', refresh_token: 'b', csrf_token: 'c', logout_token: 'd', expires_in: 300, href: 'http://site.test/' }])
    expect(unzipped(`${out}.oracle`, 'reads.json.gz')).toEqual([{ access_token: '<token>', refresh_token: '<token>', csrf_token: '<token>', logout_token: '<token>', expires_in: 300, href: 'https://drupal.invalid/' }])
    expect(oracleFiles).toEqual({ 'reads.json.gz': hash(`${out}.oracle`, 'reads.json.gz') })
    expect(files).toEqual({})
  })

  it('removes the oracle recordings of an earlier build from the directory it is given, and nothing else there', () => {
    const out = directory()
    const oracleOut = `${out}-evidence`
    mkdirSync(oracleOut)
    for (const file of ['reads.json.gz', 'writes.json.gz', 'graphql.json.gz', 'notes.txt']) writeFileSync(join(oracleOut, file), '')
    createSnapshot({ out, oracleOut: `${oracleOut}/`, relink })
    expect(['reads.json.gz', 'writes.json.gz', 'graphql.json.gz', 'notes.txt'].filter((file) => existsSync(join(oracleOut, file)))).toEqual(['notes.txt'])
  })

  it('writes the manifest last, and leaves no list of unfinished files', () => {
    const out = directory()
    const { write, files, finish } = createSnapshot({ out, relink })
    write('index/en.json', {})
    expect(text(out, '.unfinished')).toBe('index/en.json\n')
    expect(existsSync(join(out, 'manifest.json'))).toBe(false)
    finish(manifest(files))
    expect(text(out, 'manifest.json')).toBe(JSON.stringify(manifest(files), null, 2))
    expect(existsSync(join(out, '.unfinished'))).toBe(false)
  })

  it('removes what a finished build wrote and what a stopped one did, and leaves a file neither wrote', () => {
    const out = directory()
    const finished = createSnapshot({ out, relink })
    finished.write('finished.json', {})
    finished.finish(manifest(finished.files))
    writeFileSync(join(out, 'README.md'), 'mine')
    // The second build stops before its manifest, and the third removes what it wrote.
    createSnapshot({ out, relink }).write('stopped.json', {})
    expect(['finished.json', 'manifest.json', 'stopped.json'].filter((file) => existsSync(join(out, file)))).toEqual(['stopped.json'])
    createSnapshot({ out, relink })
    expect(existsSync(join(out, 'stopped.json'))).toBe(false)
    expect(text(out, 'README.md')).toBe('mine')
    // What was removed stays listed until a build finishes.
    expect(text(out, '.unfinished')).toBe('finished.json\nstopped.json\n')
  })
})
