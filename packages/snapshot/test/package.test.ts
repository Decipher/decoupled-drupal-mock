import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { commandLine } from '../src/version'

const root = join(import.meta.dirname, '..')
const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { files: string[], bin: string, exports: Record<string, string> }
/** npm packs the manifest whatever `files` says. */
const packed = [...manifest.files, 'package.json']

/**
 * Every file that a module reads by its place in the package, as the compiled module in `dist/` looks for it. The
 * template of `pack` holds the text of another package's module, which reads a file of that package.
 */
const readByPlace = readdirSync(join(root, 'src'), { recursive: true, encoding: 'utf8' })
  .filter((file) => file.endsWith('.ts') && file !== join('pack', 'template.ts'))
  .flatMap((file) => [...readFileSync(join(root, 'src', file), 'utf8').matchAll(/new URL\('([^']+)', import\.meta\.url\)/g)]
    .map(([, path]) => relative(root, join(root, 'dist', dirname(file), path!))))

describe('the package', () => {
  it('reads files by their place, so this test looks at something', () => {
    expect([...new Set(readByPlace)].sort()).toEqual(['package.json', 'schema.json'])
  })

  it.each([...new Set(readByPlace)])('packs %s, which the compiled code reads', (file) => {
    // The compiler writes only JavaScript to `dist/`, so a data file there would be missing.
    expect(file).not.toMatch(/^(dist|\.\.)\//)
    expect(existsSync(join(root, file))).toBe(true)
    expect(packed).toContain(file)
  })

  it('has its command and the schema for an editor', () => {
    expect(manifest.bin).toBe('dist/cli.js')
    expect(existsSync(join(root, 'src/cli.ts'))).toBe(true)
    expect(manifest.exports['./schema.json']).toBe('./schema.json')
  })
})

describe('a command in a message', () => {
  const name = 'decoupled-drupal-mock-snapshot'

  it('names the tag of a prerelease, as npx takes another version without it', () => {
    expect(commandLine('record', { name, version: '1.0.0-alpha.7' })).toBe(`npx ${name}@alpha record`)
    expect(commandLine('record', { name, version: '1.0.0' })).toBe(`npx ${name} record`)
    expect(commandLine('init')).toMatch(/^npx decoupled-drupal-mock-snapshot\S* init$/)
  })
})
