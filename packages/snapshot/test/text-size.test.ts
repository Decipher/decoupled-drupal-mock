/** The stop at a type with more text than Node allows in one. The real limit takes 500 MB, so a small one stands in for it. */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { gather, MOST_TEXT } from '../src/record/text-size'
import { recordSiteOf, resource, row } from './sanitize-site'
import type { Row } from './sanitize-site'
import { closeServers } from './serve'

vi.mock('../src/record/text-size', async (original) => ({ ...await original<typeof import('../src/record/text-size')>(), MOST_TEXT: 100_000 }))
afterEach(closeServers)

const PAGE = 'node--page'
const pages = (count: number, title = 'x'.repeat(800)): Row[] => Array.from({ length: count }, (_, index) => row(PAGE, `p${index}`, { drupal_internal__nid: index, title, status: true, created: index }))
const record = (rows: Row[], config: Record<string, unknown> = {}, visitor = true) => recordSiteOf({ types: { [PAGE]: rows }, pages: [PAGE] }, { languages: { en: '' }, ...config }, { visitor })

describe('a type with too much text for a snapshot', () => {
  it.each([['a visitor', true], ['an administrator', false]])('stops a recording as %s at the page that passes it, and writes nothing', async (_, visitor) => {
    const { code, err, lines, beside } = await record(pages(400), {}, visitor)
    expect(code).toBe(1)
    expect(err.slice(-2)).toEqual([
      'node--page has too much text for a snapshot. The first 150 resources that were read have more than 0.1 million characters, which is the most that a snapshot can hold of a type in one language. Nothing was written.',
      'Limit the type in the config, and record again: `"limits": { "node--page": { "newest": 500 } }`.',
    ])
    expect(lines().filter((line) => line.includes('page%5Blimit%5D=50'))).toHaveLength(3)
    expect(beside()).toEqual(['config.json'])
  })

  it('is recorded with a limit that keeps it below', async () => {
    const made = await record(pages(400), { limits: { [PAGE]: { newest: 90 } } })
    expect(made.code, made.out.join('\n')).toBe(0)
    expect(made.resources(PAGE)).toHaveLength(90)
  })

  it('is told by its characters and not by how many resources it has', async () => {
    expect((await record(pages(400, 'x'))).code).toBe(0)
  })
})

describe('the count of a type\'s text', () => {
  it('starts over with a list that is read again', () => {
    const page = [resource(PAGE, 'a', { title: 'x'.repeat(100) })]
    const { add, startOver, resources } = gather(JSON.stringify(page).length * 2)
    for (let read = 0; read < 3; read++) {
      add(page)
      add(page)
      startOver()
    }
    add(page)
    add(page)
    expect(resources).toHaveLength(2)
    expect(() => { add(page) }).toThrow('The first 3 resources')
  })

  it('leaves room below the most that Node allows', async () => {
    const { MOST_TEXT: real } = await vi.importActual<typeof import('../src/record/text-size')>('../src/record/text-size')
    expect(MOST_TEXT).toBe(100_000)
    expect(real).toBe(500_000_000)
    expect(real).toBeLessThan((await import('node:buffer')).constants.MAX_STRING_LENGTH)
  })
})
