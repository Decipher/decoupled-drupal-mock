// Writes what `diff` found as Markdown. It must not compare anything itself.
import type { AnswerChanges, Change, Content, Findings, HeaderChange, ReferenceChange, Shape, StatusChange, TypeChanges, Unlike, WithoutAttributes } from './findings.ts'

/** How many items a list of the content names before it gives the rest as a count. The shape is always whole. */
const SHOWN = 8

/** A list cut to what a reader takes in, with the rest as a count. */
const some = (items: string[]): string => (items.length > SHOWN ? `${items.slice(0, SHOWN).join(', ')} and ${items.length - SHOWN} more` : items.join(', '))

const code = (items: string[]): string[] => items.map((item) => `\`${item}\``)
const list = (items: string[]): string => code(items).join(', ')
const change = ({ from, to }: Change): string => `${from} to ${to}`
const statusLine = ({ request, from, to }: StatusChange): string => `- \`${request}\`: ${from} to ${to}`

/** One heading and what is under it. A section with nothing in it is not printed. */
type Section = [title: string, lines: string[]]

const drupalLines = ({ core, profile, modules, patches }: Shape['drupal']): string[] => [
  ...(core ? [`- Core: ${change(core)}`] : []),
  ...(profile ? [`- Profile: ${change(profile)}`] : []),
  ...([['Added', modules.added], ['Removed', modules.removed], ['Updated', Object.fromEntries(Object.entries(modules.updated).map(([name, versions]) => [name, change(versions)]))]] as const)
    .filter(([, versions]) => Object.keys(versions).length)
    .map(([what, versions]) => `- ${what} modules: ${Object.entries(versions).map((version) => version.join(' ')).join(', ')}`),
  ...(patches.length ? [`- The patches changed: ${patches.join(', ')}`] : []),
]

const languageLines = ({ added, removed, prefixes, default: main }: Shape['languages']): string[] => [
  ...(main ? [`- Default language: ${change(main)}`] : []),
  ...(added.length ? [`- Added ${added.join(', ')}`] : []),
  ...(removed.length ? [`- Removed ${removed.join(', ')}`] : []),
  ...Object.entries(prefixes).map(([langcode, { from, to }]) => `- The prefix of ${langcode}: \`/${from}\` to \`/${to}\``),
]

const typeLines = (types: Shape['types']): string[] => Object.entries(types).flatMap(([langcode, { added, removed, moved, leftOut }]) => [
  ...(added.length ? [`- ${langcode}: added ${list(added)}`] : []),
  ...(removed.length ? [`- ${langcode}: removed ${list(removed)}`] : []),
  ...(leftOut.length ? [`- ${langcode}: in the index alone, as the snapshot leaves them out: ${list(leftOut)}`] : []),
  ...(moved.length ? [`- ${langcode}: another path for ${list(moved)}`] : []),
])

const linkLines = (links: Shape['links']): string[] => Object.entries(links).flatMap(([langcode, changes]) =>
  (['added', 'removed', 'changed'] as const).flatMap((what) => changes[what].length ? [`- ${langcode}: ${what} ${list(changes[what])}`] : []))

const fieldLines = (fields: Shape['fields']): string[] => Object.entries(fields).map(([type, { added, removed, kinds }]) => `- \`${type}\`: ${[
  ...(added.length ? [`added ${list(added)}`] : []),
  ...(removed.length ? [`removed ${list(removed)}`] : []),
  ...Object.entries(kinds).map(([field, { from, to }]) => `\`${field}\` was ${from.join(' or ')} and is ${to.join(' or ')}`),
].join('. ')}`)

/** The fields of a long list are in the JSON. Where that is every field, saying so is the whole of it. */
const referenceLine = ({ key, change, everywhere, fields }: ReferenceChange): string => `- References ${change} \`${key}\` in their meta: ${everywhere && Object.values(fields).flat().length > SHOWN
  ? 'every field that both snapshots have references in'
  : Object.entries(fields).map(([type, names]) => `\`${type}\` (${list(names)})`).join(', ')}`

const KEPT = { public: 'answers a cache may keep', private: 'answers no cache may keep' }
const headerLine = ({ answers, header, from, to }: HeaderChange): string => `- \`${header}\` of ${KEPT[answers]}: ${[from, to].map((value) => value === null ? 'none' : `\`${value}\``).join(' to ')}`

/** The methods in their order, with the language that the last one falls back to. */
const methodsOf = ({ interface: methods, selected }: NonNullable<Shape['languageDetection']>['from']): string => `${methods.join(', ') || 'none'}${selected ? ` (${selected})` : ''}`

const shapeSections = ({ drupal, languages, types, links, fields, references, access, filters, cache, languageDetection, statuses }: Shape): Section[] => [
  ['Drupal', drupalLines(drupal)],
  ['Languages', languageLines(languages)],
  ['Resource types', typeLines(types)],
  ['Other links of the index', linkLines(links)],
  ['Fields', fieldLines(fields)],
  ['References', references.map(referenceLine)],
  ['Visitor access', Object.entries(access.visitor).map(([langcode, names]) => `- ${langcode}: what a visitor may read changed for ${list(names)}`)],
  ['Account access', access.accounts.length ? [`- What the accounts with these ids may read changed: ${access.accounts.join(', ')}`] : []],
  ['Filter paths', [
    ...(filters.types.length ? [`- What Drupal answers a filter on changed for ${list(filters.types)}`] : []),
    ...(filters.hiddenFields.length ? [`- What Drupal answers a filter on a field that a reader cannot see changed for ${list(filters.hiddenFields)}`] : []),
  ]],
  ['Cache headers', cache.map(headerLine)],
  ['Language detection', languageDetection ? [`- ${methodsOf(languageDetection.from)} to ${methodsOf(languageDetection.to)}`] : []],
  ['Recorded routes', statuses.routes.map(statusLine)],
  ['Recorded requests', statuses.requests.map(statusLine)],
  ['Write scripts, by status', statuses.writes.map(({ script, from, to }) => `- "${script}": ${from.join(' ')} to ${to.join(' ')}`)],
]

/** What became of a type in one language, as a cell of the table. */
const cellOf = ({ from, to, added, removed, changed, fields }: TypeChanges): string => {
  if (from === null) return `new, ${to}`
  if (to === null) return `gone, was ${from}`
  const names = Object.entries(fields).sort(([, a], [, b]) => b - a).map(([field]) => field)
  return `${from} to ${to}: ${[...(added.count ? [`${added.count} added`] : []), ...(removed.count ? [`${removed.count} removed`] : []), ...(changed.count ? [`${changed.count} changed (${some(code(names))})`] : [])].join(', ')}`
}

const resourceLines = (resources: TypeChanges[], language: string | undefined): string[] => {
  if (!resources.length) return []
  const languages = [...new Set(resources.map((row) => row.language))].sort()
  const cell = (type: string, langcode: string): string => { const row = resources.find((one) => one.type === type && one.language === langcode); return row ? cellOf(row) : '' }
  // A change is usually the same in each language, so the entities are named in one.
  const named = resources.filter((row) => row.language === (language ?? languages[0]) && row.from !== null && row.to !== null).map((row) => `- \`${row.type}\`, ${row.language}: ${(['added', 'removed', 'changed'] as const).flatMap((what) => row[what].count && row[what].labels ? [`${what} ${some(row[what].labels)}`] : []).join('. ')}`).filter((line) => !line.endsWith(': '))
  return [
    // One row per type, its languages together.
    `| Type | ${languages.join(' | ')} |`, `| --- | ${languages.map(() => '---').join(' | ')} |`,
    ...[...new Set(resources.map(({ type }) => type))].map((type) => `| \`${type}\` | ${languages.map((langcode) => cell(type, langcode)).join(' | ')} |`),
    ...(named.length ? ['', 'Each entity is named by its internal id, so one that kept its name under another id reads as a change.', '', ...named] : []),
  ]
}

const answerLines = ({ total, added, removed, statuses, bodies }: AnswerChanges): string[] => [
  ...(added.length ? [`- ${added.length} added: ${some(code(added))}`] : []),
  ...(removed.length ? [`- ${removed.length} removed: ${some(code(removed))}`] : []),
  ...statuses.slice(0, SHOWN).map(statusLine),
  ...(statuses.length > SHOWN ? [`- and ${statuses.length - SHOWN} more changes of status`] : []),
  ...(bodies.length ? [`- ${bodies.length} of ${total} answer with the same status and a different body: ${some(code(bodies))}`] : []),
]

const contentSections = ({ resources, routes, access, requests, writes }: Content, language: string | undefined): Section[] => [
  ['Resources', resourceLines(resources, language)],
  ['Recorded routes', answerLines(routes)],
  ['Visitor access', Object.entries(access.visitor).map(([langcode, names]) => `- ${langcode}: which resources a visitor may read changed for ${some(code(names))}`)],
  ['Account access', access.accounts.length ? [`- Which resources the accounts with these ids may read changed: ${some(access.accounts)}`] : []],
  ['Recorded requests', answerLines(requests)],
  ['Write scripts', [...writes.added.map((script) => `- New script "${script}"`), ...writes.removed.map((script) => `- Script "${script}" is gone`)]],
]

const part = (title: string, sections: Section[]): string[] => {
  const found = sections.filter(([, lines]) => lines.length)
  return [`## ${title}`, ...(found.length ? found.map(([name, lines]) => `### ${name}\n\n${lines.join('\n')}`) : ['No change.'])]
}

const policyLabel = ({ sanitized, policy }: Extract<Unlike, { what: 'policy' }>['from']): string => sanitized ? `sanitized (\`${policy.slice(0, 12)}\`)` : 'not sanitized'
const limitsLabel = (limits: object): string => Object.keys(limits).length ? `\`${JSON.stringify(limits)}\`` : 'none'

const unlikeLine = (entry: Unlike): string => {
  switch (entry.what) {
    case 'unknown': return `- The ${entry.from ? 'new' : 'old'} one does not say how it was made, as a preset does not.`
    case 'access': return `- Access level: ${change(entry)}. An administrator reads types, fields and unpublished content that a visitor does not.`
    case 'policy': return `- Sanitization policy: ${policyLabel(entry.from)} to ${policyLabel(entry.to)}. Fields that were replaced show as changed, and what was left out shows as added or removed.`
    case 'limits': return `- Limits: ${limitsLabel(entry.from)} to ${limitsLabel(entry.to)}`
    case 'files': return `- Public files: ${change(entry)}`
  }
}

/** A line for each type, with its languages only where their numbers differ. */
const bareLines = (bare: WithoutAttributes[]): string[] => [...new Set(bare.map(({ type }) => type))].flatMap((type) => {
  const byCount = new Map<string, string[]>()
  for (const { language, from, to } of bare.filter((one) => one.type === type)) {
    const count = from === to ? `${from} on each side` : `${from} in the old snapshot and ${to} in the new one`
    byCount.set(count, [...(byCount.get(count) ?? []), language])
  }
  return [...byCount].map(([count, languages]) => `- \`${type}\`${byCount.size > 1 ? `, ${languages.join(', ')}` : ''}: ${count}`)
})

/** What a reader has to know before the findings. */
const caveats = ({ unlike, limited, notCompared, withoutAttributes }: Findings): string[] => [
  ...(unlike.length ? [`These two were not made alike, so what follows can come from that and not from the site:\n\n${unlike.map(unlikeLine).join('\n')}`] : []),
  ...(limited.length ? [`Limited to some of their resources, so the ones that came or went are counted and not named: ${list(limited)}.`] : []),
  ...(notCompared.length ? [`Not compared, as only one of the two has a record of it: ${notCompared.join(', ')}.`] : []),
  ...(withoutAttributes.length ? [`Not compared, as these resources have no attributes to match them by:\n\n${bareLines(withoutAttributes).join('\n')}`] : []),
]

/**
 * Writes the findings as Markdown, for a reviewer to read.
 *
 * @param findings - What was found. Without its content, the shape is written alone.
 * @param language - The language to name the entities in, which is the default one of the new snapshot.
 */
export const markdownOf = (findings: Findings, language?: string): string => `${[
  ...caveats(findings),
  ...part('Shape', shapeSections(findings.shape)),
  ...(findings.content ? part('Content', contentSections(findings.content, language)) : []),
].join('\n\n')}\n`
