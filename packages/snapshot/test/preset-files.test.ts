/** The files of each preset's package, held to the template that `pack` writes a package from. */

import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { presetFiles, presetsIn, writePresetFiles } from '../src/preset-files'

const root = fileURLToPath(new URL('../../..', import.meta.url))
const presets = presetsIn(root)
const read = (preset: string, file: string): string => readFileSync(join(root, 'presets', preset, file), 'utf8')

describe('the presets', () => {
  it('are all looked at', () => {
    expect(presets).toEqual(readdirSync(join(root, 'presets')).filter((name) => existsSync(join(root, 'presets', name, 'package.json'))).sort())
    expect(presets).toContain('umami')
  })

  it.each(presets)('have the files of the template: %s. `yarn presets:files` writes them', (preset) => {
    const files = presetFiles(preset, read(preset, 'package.json'))
    expect(Object.keys(files).sort()).toEqual(['bin.js', 'index.d.ts', 'index.js', 'package.json'])
    for (const [file, text] of Object.entries(files)) expect(read(preset, file), file).toBe(text)
  })
})

describe('writing the files of a preset', () => {
  /** A repository with one preset, whose package.json is Umami's with keys over it. */
  const repository = (over: Record<string, unknown> = {}): { root: string, path: (file: string) => string } => {
    const dir = mkdtempSync(join(tmpdir(), 'presets-'))
    mkdirSync(join(dir, 'presets/other'), { recursive: true })
    mkdirSync(join(dir, 'presets/notes'))
    cpSync(join(root, 'presets/umami/README.md'), join(dir, 'presets/other/README.md'))
    writeFileSync(join(dir, 'presets/other/package.json'), JSON.stringify({ ...JSON.parse(read('umami', 'package.json')) as object, ...over }))
    return { root: dir, path: (file) => join(dir, 'presets/other', file) }
  }

  it('takes its version, description, keywords and engine from its package.json, and the rest from the template', () => {
    const { root: dir, path } = repository({ version: '9.0.0', description: 'Other.', keywords: ['other'], peerDependencies: { 'decoupled-drupal-mock': '^9.0.0' }, files: ['dump'], scripts: { postinstall: 'x' } })
    expect(writePresetFiles(dir)).toEqual(['other'])
    const manifest = JSON.parse(readFileSync(path('package.json'), 'utf8')) as Record<string, unknown>
    expect(manifest).toEqual({ ...JSON.parse(read('umami', 'package.json')) as object, name: 'decoupled-drupal-mock-other', version: '9.0.0', description: 'Other.', keywords: ['other'], peerDependencies: { 'decoupled-drupal-mock': '^9.0.0' }, repository: { type: 'git', url: 'git+https://github.com/Decipher/decoupled-drupal-mock.git', directory: 'presets/other' } })
    expect(readFileSync(path('bin.js'), 'utf8')).toContain('`npx decoupled-drupal-mock-other [options]` serves this preset')
    expect(statSync(path('bin.js')).mode & 0o111).toBe(0o111)
  })

  // Changesets writes the range of a preset at a release. So it does not go by the version of the tool, as the range of a
  // packed snapshot does.
  it('leaves the range on the engine as it is, whatever the version of the tool', () => {
    const { root: dir, path } = repository({ peerDependencies: { 'decoupled-drupal-mock': '^0.1.0' } })
    writePresetFiles(dir)
    expect(JSON.parse(readFileSync(path('package.json'), 'utf8'))).toMatchObject({ peerDependencies: { 'decoupled-drupal-mock': '^0.1.0' } })
  })

  it('leaves every other file of it alone', () => {
    const { root: dir, path } = repository()
    writePresetFiles(dir)
    expect(readdirSync(path('.')).sort()).toEqual(['README.md', 'bin.js', 'index.d.ts', 'index.js', 'package.json'])
    expect(readFileSync(path('README.md'), 'utf8')).toBe(read('umami', 'README.md'))
  })
})
