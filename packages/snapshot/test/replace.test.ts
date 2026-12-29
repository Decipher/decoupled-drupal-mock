import * as fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { failureOf } from '../src/exit'
import { createSnapshot } from '../src/write/snapshot'
import type { Manifest } from 'decoupled-drupal-mock'

/** The renames that fail, by their number from the first. */
const failing = vi.hoisted(() => ({ at: new Set<number>(), asked: 0 }))
vi.mock('node:fs', async (original) => {
  const real = await original<typeof fs>()
  const renameSync: typeof fs.renameSync = (from, to) => {
    if (failing.at.has(++failing.asked)) throw Object.assign(new Error(`rename ${failing.asked} failed`), { syscall: 'rename' })
    real.renameSync(from, to)
  }
  return { ...real, renameSync }
})
afterEach(() => { failing.at.clear() })

const build = (out: string, body: string, fail: number[] = []): void => {
  const { write, recordOracle, finish } = createSnapshot({ out, relink: (text) => text })
  write('a.json', body)
  write('b.json', body)
  recordOracle('reads.json.gz', body)
  Object.assign(failing, { asked: 0, at: new Set(fail) })
  finish(({ files }) => ({ files }) as Manifest)
}
const read = (dir: string): Record<string, string> => Object.fromEntries((fs.readdirSync(dir, { recursive: true }) as string[]).sort().filter((path) => fs.statSync(join(dir, path)).isFile()).map((path) => [path, fs.readFileSync(join(dir, path), 'base64')]))
const start = () => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'replace-'))
  build(join(dir, 'dump'), 'first')
  return { dir, out: join(dir, 'dump'), before: read(dir) }
}

describe('a replacement that fails', () => {
  // Four files are taken away and four are put in place.
  it.each([1, 2, 3, 4, 5, 6, 7, 8])('at move %i leaves the earlier build as it was', (move) => {
    const { dir, out, before } = start()
    expect(() => { build(out, 'second', [move]) }).toThrow(`rename ${move} failed`)
    expect(read(dir)).toEqual(before)
    expect(fs.readdirSync(dir).sort()).toEqual(['dump', 'dump.oracle'])
  })

  it('says where the earlier files are when they cannot be put back, and keeps them', () => {
    const { dir, out, before } = start()
    let failure: unknown
    try { build(out, 'second', [3, 4]) } catch (err) { failure = err }
    expect(failureOf(failure)).toEqual({ code: 1, message: `The new files could not be put in place: rename 3 failed. Nor could the earlier ones be put back: rename 4 failed. The earlier ones that are missing are in ${dir}/dump.oracle.ddm-partial/old and ${dir}/dump.ddm-partial/old.` })
    const left = read(dir)
    expect(left['dump.oracle.ddm-partial/old/reads.json.gz']).toBe(before['dump.oracle/reads.json.gz'])
    expect(left['dump.ddm-partial/old/manifest.json']).toBe(before['dump/manifest.json'])
    // The next build that finishes needs nothing of it.
    build(out, 'third')
    expect(Object.keys(read(dir))).toEqual(Object.keys(before))
  })
})

describe('the report beside a snapshot', () => {
  const withReport = (out: string, text?: string): void => {
    const { write, writeReport, finish, reportOut } = createSnapshot({ out, relink: () => 'relinked' })
    expect(reportOut).toBe(`${out}.report`)
    write('a.json', 'a')
    if (text) writeReport('report.md', text)
    finish(({ files }) => ({ files }) as Manifest)
  }

  it('is written as it is, and is not in the manifest', () => {
    const { dir, out } = start()
    withReport(out, 'What it holds')
    expect(fs.readFileSync(join(dir, 'dump.report/report.md'), 'utf8')).toBe('What it holds')
    expect(fs.readFileSync(join(out, 'manifest.json'), 'utf8')).not.toContain('report')
  })

  it('goes when the next build has none, and what the operator put there stays', () => {
    const { dir, out } = start()
    withReport(out, 'What it holds')
    fs.writeFileSync(join(dir, 'dump.report/notes.md'), 'mine')
    withReport(out)
    expect(fs.readdirSync(join(dir, 'dump.report'))).toEqual(['notes.md'])
  })
})
