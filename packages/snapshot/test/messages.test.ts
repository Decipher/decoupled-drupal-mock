/** The words of the tool's messages: snapshot, preset, record and recorded requests, as the README's terms have them. */

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const src = join(import.meta.dirname, '../src')

/** The repository's own scripts, for whoever maintains the presets, and the code of a packed snapshot, which nobody is told. */
const APART = ['overlay.ts', 'overlay-cli.ts', 'rebuild-summary.ts', 'preset-files.ts', join('pack', 'template.ts')]

const OLD = /(?<![/.])\b(?:dump(?:s|ed)?|crawl(?:s|ed|er)?|oracles?|(?:re)?builds?|(?:re)?built)\b/i

/** Where one of them is the right word: how the project is made, a rule of the tool's own, Drupal's caches and a frontend. */
const OTHER = /built by a human|built-in|rebuild (?:its|drupal's) caches|build and test a frontend/gi

/** The texts of a module that have a space, and so may be read by somebody. A name in backticks is code. */
const textsOf = (file: string): string[] => {
  const found: string[] = []
  const visit = (node: ts.Node): void => {
    if (ts.isTemplateExpression(node)) found.push([node.head.text, ...node.templateSpans.map(({ literal }) => literal.text)].join('…'))
    else if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) found.push(node.text)
    ts.forEachChild(node, visit)
  }
  visit(ts.createSourceFile(file, readFileSync(join(src, file), 'utf8'), ts.ScriptTarget.Latest))
  return found.filter((text) => text.includes(' ')).map((text) => text.replace(/`[^`]*`/g, '').replace(OTHER, ''))
}

describe('the messages of the snapshot tool', () => {
  const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.ts') && !APART.includes(file))

  it('are read here', () => {
    expect(files.flatMap(textsOf).some((text) => text.startsWith('No command was given'))).toBe(true)
  })

  it('have no old word for a snapshot, or for making one', () => {
    expect(files.flatMap((file) => textsOf(file).filter((text) => OLD.test(text)).map((text) => `${file}: ${text}`))).toEqual([])
  })
})
