/** Which part of a recording a row of the request table is for. */
const PARTS = [
  ['router lookups', /\/router\//],
  ['views and menus', /\/(?:views|menu_items|system\/menu)\b/],
  ['public files', /\/sites\//],
  ['collections', /\/jsonapi\b/],
]
const partOf = (row) => PARTS.find(([, pattern]) => pattern.test(row))?.[0] ?? 'other'

/**
 * Reads the figures that `record` prints at its end.
 *
 * @param lines - What it printed.
 * @param seconds - How long it took.
 * @returns The requests, by part and in all, and the lines on their times and sizes.
 */
export const figuresOf = (lines, seconds) => {
  const table = lines.slice(lines.indexOf('Requests sent:') + 1).map((line) => /^ *(\d+) {2}(\S+ +\S+)$/.exec(line))
  const rows = table.slice(0, table.indexOf(null) < 0 ? undefined : table.indexOf(null))
  const requests = {}
  for (const [, count, row] of rows) requests[partOf(row)] = (requests[partOf(row)] ?? 0) + Number(count)
  const total = Object.values(requests).reduce((sum, count) => sum + count, 0)
  return {
    requests,
    total,
    perSecond: Math.round(total / seconds * 10) / 10,
    said: lines.filter((line) => /^(?: {2}(?:Time|Size|Waits)|Requests (?:in all|for the places)|recorded )/.test(line)).map((line) => line.trim()),
    end: lines.at(-1),
  }
}
