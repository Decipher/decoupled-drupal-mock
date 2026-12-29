import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { AI_USE_PAGE, SANITIZATION, STATEMENT } from '../packages/snapshot/src/ai-use.ts'

const root = join(import.meta.dirname, '..')
const read = (file) => readFileSync(join(root, file), 'utf8')

/** The first text of a page, after its title and badges. */
const opening = (page) => page.split(/\n{2,}/).find((block) => !/^(?:#|\[!\[)/.test(block))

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
})
