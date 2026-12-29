import * as fs from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { failureOf } from '../src/exit'
import { createSnapshot, withdrawManifest } from '../src/write/snapshot'
import type { SnapshotOptions } from '../src/write/snapshot'
import type { Manifest } from 'decoupled-drupal-mock'

/** What stands in for a disk's failures. */
const disk = vi.hoisted(() => ({
  /** Renames that are done before every later one fails, as in a process that was killed. */
  renames: Infinity,
  /** A folder on a disk of its own. */
  mount: undefined as string | undefined,
  /** Whether a file can be written. */
  full: false,
  /** Whether a partial folder can be removed. */
  stuck: false,
}))
vi.mock('node:fs', async (original) => {
  const real = await original<typeof fs>()
  const failure = (code: string, syscall: string): Error => Object.assign(new Error(`${code}: ${syscall}`), { code, syscall })
  const isOn = (path: fs.PathLike): boolean => disk.mount !== undefined && `${String(path)}/`.startsWith(`${disk.mount}/`)
  return {
    ...real,
    renameSync: ((from, to) => {
      if (isOn(from) !== isOn(to)) throw failure('EXDEV', 'rename')
      if (disk.renames-- <= 0) throw failure('EIO', 'rename')
      real.renameSync(from, to)
    }) satisfies typeof fs.renameSync,
    writeFileSync: ((path, ...rest) => {
      if (disk.full) throw failure('ENOSPC', 'write')
      real.writeFileSync(path, ...rest)
    }) satisfies typeof fs.writeFileSync,
    rmSync: ((path, options) => {
      if (disk.stuck && String(path).endsWith('.ddm-partial')) throw failure('EACCES', 'rm')
      real.rmSync(path, options)
    }) satisfies typeof fs.rmSync,
  }
})
afterEach(() => { Object.assign(disk, { renames: Infinity, mount: undefined, full: false, stuck: false }) })

/** Writes a build with these files of the dump. What `during` sets is so from when it begins to write. */
const build = (options: Omit<SnapshotOptions, 'relink'>, body: string, files: string[], during: Partial<typeof disk> = {}): Manifest => {
  const { write, recordOracle, writeReport, finish } = createSnapshot({ ...options, relink: (text) => text })
  for (const file of files) write(file, body)
  recordOracle('reads.json.gz', body)
  writeReport('report.md', body)
  Object.assign(disk, during)
  return finish((hashes) => hashes as unknown as Manifest)
}
const read = (dir: string): Record<string, string> => Object.fromEntries((fs.readdirSync(dir, { recursive: true }) as string[]).sort().map((path) => [path, fs.statSync(join(dir, path)).isFile() ? fs.readFileSync(join(dir, path), 'base64') : 'folder']))
const place = (): { dir: string, out: string } => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'partial-'))
  return { dir, out: join(dir, 'dump') }
}
const FIRST = ['a.json', 'both/b.json', 'taken']
const SECOND = ['a.json', 'both/c.json', 'new/deep/d.json', 'taken/e.json']

describe('a folder on another disk than the one beside it', () => {
  it.each(['dump', 'dump.oracle', 'dump.report'])('gets its files, and nothing else, when it is %s', (mounted) => {
    const { dir, out } = place()
    fs.mkdirSync(join(dir, mounted))
    disk.mount = join(dir, mounted)
    build({ out }, 'first', ['a.json', 'b.json'])
    build({ out }, 'second', ['a.json'])
    expect(Object.keys(read(dir))).toEqual(['dump', 'dump.oracle', 'dump.oracle/reads.json.gz', 'dump.report', 'dump.report/report.md', 'dump/a.json', 'dump/manifest.json'])
    expect(fs.readFileSync(join(out, 'a.json'), 'utf8')).toBe('"second"')
  })
})

describe('an output folder', () => {
  it.each(['out', 'oracleOut'])('that is a file stops the build at its start, as `%s`', (key) => {
    const { dir, out } = place()
    fs.writeFileSync(join(dir, 'file'), 'mine')
    let failure: unknown
    try { createSnapshot({ out, [key]: join(dir, 'file'), relink: String }) } catch (err) { failure = err }
    expect(failureOf(failure).code).toBe(1)
    expect(fs.readdirSync(dir)).toEqual(['file'])
  })

  it.each([
    ['the same', (out: string) => out],
    ['where the new files of the dump go', (out: string) => `${out}.ddm-partial`],
    ['below that', (out: string) => `${out}.ddm-partial/oracle`],
    ['inside the dump where they go on another disk', (out: string) => `${out}/.ddm-partial`],
    ['the folder of the report', (out: string) => `${out}.report`],
    ['the one whose new files go to the dump', (out: string) => out.replace(/\.ddm-partial$/, '')],
  ])('for the oracle is refused when it is %s', (_, oracleOut) => {
    const { dir } = place()
    const out = join(dir, 'dump.ddm-partial')
    fs.mkdirSync(oracleOut(out), { recursive: true })
    fs.writeFileSync(join(oracleOut(out), 'mine'), '')
    const before = read(dir)
    for (const start of [() => createSnapshot({ out, oracleOut: oracleOut(out), relink: String }), () => { withdrawManifest({ out, oracleOut: oracleOut(out) }) }]) expect(start).toThrow(`\`oracleOut\` is ${oracleOut(out)}, which a build into ${out} uses for itself.`)
    expect(read(dir)).toEqual(before)
  })
})

describe('a build whose process was killed while it replaced an earlier one', () => {
  // Six files are taken away and seven are put in place.
  const moves = Array.from({ length: 13 }, (_, done) => done)

  it.each(moves.flatMap((done) => [[done, undefined], [done, 'dump'], [done, 'dump.oracle'], [done, 'dump.report']] as const))('after %i moves is undone by the next one, which may fail itself (disk: %s)', (done, mounted) => {
    const { dir, out } = place()
    if (mounted) {
      fs.mkdirSync(join(dir, mounted))
      disk.mount = join(dir, mounted)
    }
    build({ out }, 'first', FIRST)
    const before = read(dir)
    expect(() => build({ out }, 'second', SECOND, { renames: done })).toThrow()
    if (done) expect(read(dir)).not.toEqual(before)
    disk.renames = Infinity
    expect(() => build({ out }, 'third', ['z.json'], { full: true })).toThrow('ENOSPC')
    expect(read(dir)).toEqual(before)
  })

  it.each(moves.slice(1))('is undone in the end when putting it back is killed too, after %i moves', (done) => {
    const { dir, out } = place()
    build({ out }, 'first', FIRST)
    const before = read(dir)
    expect(() => build({ out }, 'second', SECOND, { renames: 10 })).toThrow()
    disk.renames = done
    // The folders for the next run's own files are tried with renames as well.
    expect(() => createSnapshot({ out, relink: String })).toThrow()
    disk.renames = Infinity
    createSnapshot({ out, relink: String })
    expect(read(dir)).toEqual(before)
  })

  it('says where the earlier files are when they cannot be put back', () => {
    const { dir, out } = place()
    build({ out }, 'first', FIRST)
    expect(() => build({ out }, 'second', SECOND, { renames: 3 })).toThrow()
    disk.renames = 0
    let failure: unknown
    try { createSnapshot({ out, relink: String }) } catch (err) { failure = err }
    expect(failureOf(failure)).toEqual({ code: 1, message: `An earlier run was stopped while it replaced the files in ${out} and ${out}.oracle and ${out}.report, and they could not be put back: EIO: rename. The ones that are missing are in ${dir}/dump.ddm-partial/old and ${dir}/dump.oracle.ddm-partial/old and ${dir}/dump.report.ddm-partial/old.` })
  })

  it('leaves the list of a withdrawn manifest as it was', () => {
    const { dir, out } = place()
    build({ out }, 'first', FIRST)
    withdrawManifest({ out })
    const before = read(dir)
    expect(() => build({ out }, 'second', SECOND, { renames: 7 })).toThrow()
    disk.renames = Infinity
    withdrawManifest({ out })
    expect(read(dir)).toEqual(before)
  })

  it('moves nothing its list names outside the folder', () => {
    const { dir, out } = place()
    build({ out }, 'first', FIRST)
    expect(() => build({ out }, 'second', SECOND, { renames: 10 })).toThrow()
    fs.writeFileSync(join(dir, 'mine'), 'mine')
    fs.appendFileSync(join(dir, 'dump.ddm-partial/placing'), '../mine\n')
    disk.renames = Infinity
    createSnapshot({ out, relink: String })
    expect(fs.readFileSync(join(dir, 'mine'), 'utf8')).toBe('mine')
  })
})

describe('a partial folder that cannot be removed', () => {
  it('is named, and the build that is in place is done', () => {
    const { dir, out } = place()
    const lines: string[] = []
    build({ out }, 'first', FIRST)
    const { files } = build({ out, log: (line) => { lines.push(line) } }, 'second', SECOND, { stuck: true })
    expect(Object.keys(files)).toEqual(SECOND)
    expect(lines).toEqual([out, `${out}.oracle`, `${out}.report`].map((root) => `${root}.ddm-partial could not be removed: EACCES: rm. Nothing in it is needed any more.`))
    // The next build does not take the finished one for an interrupted one.
    disk.stuck = false
    const after = Object.fromEntries(Object.entries(read(dir)).filter(([path]) => !path.includes('.ddm-partial')))
    createSnapshot({ out, relink: String })
    expect(read(dir)).toEqual(after)
  })

  it('does not hide why a build failed', () => {
    const { out } = place()
    expect(() => build({ out }, 'first', FIRST, { stuck: true, full: true })).toThrow('ENOSPC')
    expect(fs.existsSync(dirname(out))).toBe(true)
  })
})
