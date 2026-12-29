import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { AI_USE_LINE, AI_USE_PAGE, SANITIZATION, STATEMENT } from '../packages/snapshot/src/ai-use.ts'

const root = join(import.meta.dirname, '..')
const read = (file) => readFileSync(join(root, file), 'utf8')

/** The first text of a page, after its title and badges. */
const opening = (page) => page.split(/\n{2,}/).find((block) => !/^(?:#|\[!\[)/.test(block))

/** The folder of each package that npm publishes, by the package's name. */
const published = ['packages', 'presets'].flatMap((group) => readdirSync(join(root, group)).map((name) => `${group}/${name}`))
  .filter((folder) => existsSync(join(root, folder, 'package.json')))
  .map((folder) => ({ folder, manifest: JSON.parse(read(`${folder}/package.json`)) }))
  .filter(({ manifest }) => !manifest.private)
  .map(({ folder, manifest }) => [manifest.name, folder])

describe('the statement on AI use', () => {
  it('is three sentences at most', () => {
    expect(STATEMENT.match(/\.(?: |$)/g).length).toBeLessThanOrEqual(3)
  })

  it('opens the page about it, which says what it means for sanitizing', () => {
    const page = read('docs/ai-use.md')
    expect(opening(page)).toBe(STATEMENT)
    expect(page).toContain(SANITIZATION)
    expect(AI_USE_PAGE.endsWith('/docs/ai-use.md')).toBe(true)
  })

  it('opens the README of the repository, with a link to the page', () => {
    expect(opening(read('README.md'))).toBe(`${STATEMENT} See [AI use](docs/ai-use.md).`)
  })

  it('is one link away from the guide for contributors', () => {
    expect(read('CONTRIBUTING.md')).toContain('](docs/ai-use.md)')
  })

  it('is looked for in every package that is published', () => {
    expect(published.map(([name]) => name)).toEqual(expect.arrayContaining(['decoupled-drupal-mock', 'decoupled-drupal-mock-snapshot', 'decoupled-drupal-mock-umami']))
  })

  it.each(published)('opens the README of %s, with the address of the page', (_, folder) => {
    expect(opening(read(`${folder}/README.md`))).toBe(`${STATEMENT} See [AI use](${AI_USE_PAGE}).`)
  })

  it('says what it means for sanitizing in the README of the snapshot tool', () => {
    expect(read('packages/snapshot/README.md')).toContain(`\n\n${SANITIZATION}\n\n`)
  })

  it('is on the page about sanitizing, with what it means there, before the first section', () => {
    const start = read('docs/sanitization.md').split('\n## ')[0]
    expect(start).toContain(`\n\n${STATEMENT} See [AI use](ai-use.md).\n\n${SANITIZATION}\n`)
  })

  it('is in short in the introduction of the guide', () => {
    expect(read('docs/snapshot-guide.md').split('\n## ')[0]).toContain(`\n\n${STATEMENT.split('. ')[0]}. See [AI use](ai-use.md).\n`)
  })

  it('is in short in the notes of a release, as the steps for one say', () => {
    expect(read('CONTRIBUTING.md').split('\n## Releases\n')[1].split('\n## ')[0]).toContain(`\n   ${AI_USE_LINE}\n`)
  })
})
