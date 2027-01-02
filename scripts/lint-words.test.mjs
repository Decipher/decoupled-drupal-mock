import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { findOldWords, isUserPage, lintWords } from './lint-words.mjs'

const words = (text, mayNameOracle) => findOldWords(text, mayNameOracle).map(({ word }) => word)

describe('the old words check', () => {
  it('finds each old word, with its line and the word to use', () => {
    expect(findOldWords('One line.\nRead the dump.')).toEqual([{ line: 2, word: 'dump', use: 'snapshot' }])
    expect(words('Dumps are crawled, and the oracle is rebuilt.')).toEqual(['Dumps', 'crawled', 'oracle', 'rebuilt'])
  })

  it('finds build where it means a recording', () => {
    expect(words('The build signs in.')).toEqual(['The build'])
    expect(words('Name the build directory.')).toEqual(['the build'])
    expect(words('Builds of the site differ.')).toEqual(['Builds of'])
    expect(words('Building a preset takes an hour.')).toEqual(['Building a preset'])
  })

  it('leaves build where it means a frontend or a package', () => {
    expect(words('Build your frontend, then run the build step. `yarn build` builds the engine.')).toEqual([])
  })

  it('leaves code, link addresses and HTML alone', () => {
    expect(words('`loadDump` reads `dump/`, see [the page](building-a-preset.md#the-dump) and https://example.org/dump')).toEqual([])
    expect(words('```sh\nyarn crawl\n```\n\n<a id="dump"></a>\n<!-- the dump -->')).toEqual([])
  })

  it('reads on after a backtick that nothing closes', () => {
    expect(words('A stray ` here.\n\nThe dump, and `code`.')).toEqual(['dump'])
  })

  it('lets the page about presets name the oracle, and nothing else', () => {
    expect(words('The oracle of a dump.', true)).toEqual(['dump'])
  })

  it('knows a page for users from one for contributors', () => {
    expect(['README.md', 'docs/a/b.md', 'packages/engine/README.md', 'presets/umami/README.md', 'examples/README.md'].every(isUserPage)).toBe(true)
    expect(['docs/recorder.md', 'CONTRIBUTING.md', 'AGENTS.md', 'packages/engine/CHANGELOG.md'].some(isUserPage)).toBe(false)
  })
})

describe('the old words command', () => {
  const hook = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.startsWith('GIT_')))
  let root
  const git = (...args) => execFileSync('git', ['-C', root, ...args], { stdio: 'pipe' })
  const command = () => spawnSync(process.execPath, [path.resolve('scripts/lint-words.mjs'), root], { encoding: 'utf8' })

  beforeEach(() => {
    // A commit hook sets GIT_DIR, and git would take this repository for the one below.
    for (const name of Object.keys(hook)) delete process.env[name]
    root = mkdtempSync(path.join(tmpdir(), 'lint-words-'))
    git('init', '-q')
    mkdirSync(path.join(root, 'docs'))
  })

  afterEach(() => {
    Object.assign(process.env, hook)
    rmSync(root, { recursive: true, force: true })
  })

  it('passes on a page with the new words, and fails once an old one is added', () => {
    const page = path.join(root, 'docs', 'guide.md')
    writeFileSync(page, 'Record a snapshot.\n')
    git('add', '.')
    expect(command().status).toBe(0)
    writeFileSync(page, 'Record a snapshot.\nServe the dump.\n')
    const failed = command()
    expect(failed.status).toBe(1)
    expect(failed.stderr).toContain('docs/guide.md:2: "dump". Say "snapshot"')
  })

  it('fails when it finds no page to read', () => {
    expect(lintWords(root)).toEqual(['No page for users was found, so nothing was checked.'])
  })
})
