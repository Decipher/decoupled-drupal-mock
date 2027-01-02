// Writes the built-in table as Markdown, for docs/sanitization.md. It must not write the file.
import type { DefaultRule, Shape } from './policy.ts'

const ACTION_NAMES = { never: 'Never read', keep: '`keep`', permitted: '`permitted`', seen: '`seen`', drop: '`drop`' }

const list = (names: string[]): string => names.map((name) => `\`${name}\``).join(', ')

const shapeText = (shape: Shape): string => 'only' in shape ? `${list(shape.only)} alone` : list(shape.all)

/** A Markdown table padded as Prettier pads one, so the formatter leaves it as it is. */
const table = (rows: string[][]): string => {
  const widths = rows[0]!.map((_, column) => Math.max(...rows.map((row) => row[column]!.length)))
  const [head, ...body] = rows.map((row) => `| ${row.map((cell, column) => cell.padEnd(widths[column]!)).join(' | ')} |`)
  return [head, `| ${widths.map((width) => '-'.repeat(width)).join(' | ')} |`, ...body].join('\n')
}

/**
 * The built-in table as Markdown.
 *
 * @param defaults - The rows.
 */
export const defaultsTable = (defaults: readonly DefaultRule[]): string => table([
  ['Types', 'Default', 'Known by these fields when renamed', 'Basis'],
  ...defaults.map(({ types, action, shapes = [], basis, unverified }) => [
    list(types),
    action ? ACTION_NAMES[action] : 'The fallback',
    shapes.map(shapeText).join(', or ') || 'Not known',
    `${basis}${unverified ? '. Unverified' : ''}`,
  ]),
  ['Everything else', 'The fallback', '', ''],
])
