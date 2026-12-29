import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Document, Manifest, Recorded, Resource } from 'decoupled-drupal-mock'
import { comparable } from 'decoupled-drupal-mock/testing'
import type { RecordedWrite } from 'decoupled-drupal-mock/recorded-writes'
import { HIDDEN_FIELDS } from './record/hidden-fields.ts'
import { INSTALL_TIMES, alignTo, read } from './compare/align.ts'
import { STABLE_KEYS } from './stable-keys.ts'

/** How many items a list names before it gives the rest as a count. */
const SHOWN = 8

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

/** A themed page of Drupal's, which differs in every build by the hashes of its aggregated CSS and JavaScript. */
const themed = (body: unknown): boolean => typeof body === 'string' && body.trimStart().startsWith('<')

/** A list cut to what a reader takes in, with the rest as a count. */
const some = (items: string[]): string => (items.length > SHOWN ? `${items.slice(0, SHOWN).join(', ')} and ${items.length - SHOWN} more` : items.join(', '))

const code = (items: string[]): string[] => items.map((item) => `\`${item}\``)

/** What names an entity in either build: its internal id or machine name, else its UUID. */
const keyOf = (resource: Resource): string => {
  const attributes = (resource.attributes || {}) as Record<string, unknown>
  const stable = STABLE_KEYS.find((key) => attributes[key] !== undefined && attributes[key] !== null)
  return stable ? String(attributes[stable]) : resource.id
}

/** What a reader knows an entity by: its id in the build, with its name or title. */
const labelOf = (resource: Resource): string => {
  const attributes = (resource.attributes || {}) as Record<string, unknown>
  const name = [attributes.name, attributes.title, attributes.label].find((value) => typeof value === 'string') as string | undefined
  const key = keyOf(resource)
  return name && name !== key ? `${key} (${name})` : key
}

/** The fields that differ between two versions of one entity, leaving out when an install made or touched it. */
const changedFields = (from: Resource, to: Resource): string[] => {
  const fields: string[] = []
  for (const part of ['attributes', 'relationships'] as const) {
    const a = (from[part] || {}) as Record<string, unknown>
    const b = (to[part] || {}) as Record<string, unknown>
    for (const field of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (part === 'attributes' && INSTALL_TIMES.includes(field)) continue
      if (!same(a[field], b[field])) fields.push(field)
    }
  }
  return fields
}

const languagesOf = (dir: string): string[] => {
  try {
    return readdirSync(join(dir, 'resources')).sort()
  } catch {
    return []
  }
}

const typesOf = (dir: string, langcode: string): string[] => {
  try {
    return readdirSync(join(dir, 'resources', langcode)).filter((file) => file.endsWith('.json.gz')).map((file) => file.slice(0, -'.json.gz'.length))
  } catch {
    return []
  }
}

/**
 * What a rebuild changed, as a page a reviewer reads in a minute. The old build is read in the new one's terms first,
 * so the UUIDs and install times every build makes afresh are not changes.
 *
 * @param from - The dump before, which need not exist: a preset's first build has none.
 * @param to - The dump after.
 * @param oracles - The recordings beside each dump, when there are some.
 * @param oracles.from - The old dump's recordings.
 * @param oracles.to - The new dump's recordings.
 * @returns The summary, as Markdown.
 * @throws {Error} When the dump after is not a finished build.
 */
export const summarise = (from: string, to: string, oracles: { from?: string | undefined, to?: string | undefined } = {}): string => {
  const align = alignTo(to, from)
  const old = <T>(dir: string, file: string): T | undefined => {
    const value = read<T>(dir, file)
    return value === undefined ? undefined : align(value) as T
  }
  const lines: string[] = []
  const section = (title: string, body: string[]): void => {
    lines.push(`## ${title}`, '', ...(body.length ? body : ['No change.']), '')
  }

  const before = read<Manifest>(from, 'manifest.json')
  const after = read<Manifest>(to, 'manifest.json')
  if (!after) throw new Error(`${to} has no manifest.json: it is not a finished build.`)
  const drupal: string[] = []
  if (!before) drupal.push(`- No build before this one. Core ${after.drupal.core}, profile ${after.drupal.profile}`)
  else {
    if (before.drupal.core !== after.drupal.core) drupal.push(`- Core ${before.drupal.core} to ${after.drupal.core}`)
    if (before.drupal.profile !== after.drupal.profile) drupal.push(`- Profile ${before.drupal.profile} to ${after.drupal.profile}`)
    if (before.defaultLanguage !== after.defaultLanguage) drupal.push(`- Default language ${before.defaultLanguage} to ${after.defaultLanguage}`)
  }
  const modulesBefore = before?.drupal.modules || {}
  const modulesAfter = after?.drupal.modules || {}
  const added = Object.keys(modulesAfter).filter((name) => !(name in modulesBefore)).sort()
  const removed = Object.keys(modulesBefore).filter((name) => !(name in modulesAfter)).sort()
  const updated = Object.keys(modulesAfter).filter((name) => name in modulesBefore && modulesBefore[name] !== modulesAfter[name]).sort()
  if (added.length) drupal.push(`- Added ${some(added.map((name) => `${name} ${modulesAfter[name]}`))}`)
  if (removed.length) drupal.push(`- Removed ${some(removed)}`)
  if (updated.length) drupal.push(`- Updated ${some(updated.map((name) => `${name} ${modulesBefore[name]} to ${modulesAfter[name]}`))}`)
  if (!same(before?.drupal.patches || {}, after?.drupal.patches || {})) drupal.push('- The patches changed')
  section('Drupal', drupal)

  const languages = [...new Set([...Object.keys(before?.languages || {}), ...Object.keys(after?.languages || {}), ...languagesOf(from), ...languagesOf(to)])].sort()
  const index: string[] = []
  for (const langcode of languages) {
    const hrefs = (document: Document | undefined): Record<string, unknown> => Object.fromEntries(Object.entries(document?.links || {}).map(([type, link]) => [type, (link as { href?: unknown } | undefined)?.href]))
    const a = hrefs(old<Document>(from, `index/${langcode}.json`))
    const b = hrefs(read<Document>(to, `index/${langcode}.json`))
    const gained = Object.keys(b).filter((type) => !(type in a)).sort()
    const lost = Object.keys(a).filter((type) => !(type in b)).sort()
    const moved = Object.keys(b).filter((type) => type in a && a[type] !== b[type]).sort()
    if (gained.length) index.push(`- ${langcode}: added ${some(code(gained))}`)
    if (lost.length) index.push(`- ${langcode}: removed ${some(code(lost))}`)
    if (moved.length) index.push(`- ${langcode}: links somewhere else for ${some(code(moved))}`)
  }
  section('Index', index)

  // One row per type, its languages together: a rebuild usually changes both the same way.
  const rows = new Map<string, Map<string, string>>()
  const details: string[] = []
  for (const langcode of languages) {
    for (const type of [...new Set([...typesOf(from, langcode), ...typesOf(to, langcode)])].sort()) {
      const a = old<Resource[]>(from, `resources/${langcode}/${type}.json.gz`)
      const b = read<Resource[]>(to, `resources/${langcode}/${type}.json.gz`)
      let cell: string | undefined
      if (!a) cell = `new, ${b!.length}`
      else if (!b) cell = `gone, was ${a.length}`
      else {
        const byKey = new Map(a.map((resource) => [keyOf(resource), resource]))
        const keys = new Set(b.map(keyOf))
        const gained = b.filter((resource) => !byKey.has(keyOf(resource))).length
        const lost = a.filter((resource) => !keys.has(keyOf(resource))).length
        const fields = new Map<string, number>()
        let changed = 0
        for (const resource of b) {
          const was = byKey.get(keyOf(resource))
          if (!was) continue
          const differ = changedFields(was, resource)
          if (differ.length) changed++
          for (const field of differ) fields.set(field, (fields.get(field) || 0) + 1)
        }
        if ((gained || lost || changed) && langcode === (after?.defaultLanguage || languages[0])) {
          const which = [
            gained ? `added ${some(b.filter((resource) => !byKey.has(keyOf(resource))).map(labelOf))}` : '',
            lost ? `removed ${some(a.filter((resource) => !keys.has(keyOf(resource))).map(labelOf))}` : '',
            changed ? `changed ${some(b.filter((resource) => byKey.has(keyOf(resource)) && changedFields(byKey.get(keyOf(resource))!, resource).length).map((resource) => `${labelOf(resource)} from ${labelOf(byKey.get(keyOf(resource))!)}`))}` : '',
          ].filter(Boolean)
          details.push(`- \`${type}\`, ${langcode}: ${which.join('. ')}`)
        }
        if (gained || lost || changed) {
          const counts = [gained ? `${gained} added` : '', lost ? `${lost} removed` : '', changed ? `${changed} changed (${some([...fields].sort((x, y) => y[1] - x[1]).map(([field]) => `\`${field}\``))})` : ''].filter(Boolean)
          cell = `${a.length} to ${b.length}: ${counts.join(', ')}`
        }
      }
      if (cell) (rows.get(type) || rows.set(type, new Map()).get(type)!).set(langcode, cell)
    }
  }
  const resources: string[] = []
  if (rows.size) {
    resources.push(`| Type | ${languages.join(' | ')} |`, `| --- | ${languages.map(() => '---').join(' | ')} |`)
    for (const [type, cells] of rows) resources.push(`| \`${type}\` | ${languages.map((langcode) => cells.get(langcode) || '').join(' | ')} |`)
    if (details.length) resources.push('', 'Each entity is named by its internal id, so one that kept its name under another id reads as a change.', '', ...details)
  }
  section('Resources', resources)

  const routesBefore = old<Record<string, Recorded>>(from, 'recorded/routes.json.gz') || {}
  const routesAfter = read<Record<string, Recorded>>(to, 'recorded/routes.json.gz') || {}
  section('Recorded routes', answers(Object.entries(routesBefore).map(([key, value]) => [key, value]), Object.entries(routesAfter).map(([key, value]) => [key, value])))

  const access: string[] = []
  for (const langcode of languages) {
    const a = (old<Record<string, unknown>>(from, `access/${langcode}.json.gz`) || {})
    const b = (read<Record<string, unknown>>(to, `access/${langcode}.json.gz`) || {})
    const types = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((type) => !same(a[type], b[type])).sort()
    if (types.length) access.push(`- ${langcode}: what a visitor may read changed for ${some(code(types))}`)
  }
  section('Visitor access', access)
  const accountsBefore = old<Record<string, unknown>>(from, 'accounts.json.gz') || {}
  const accountsAfter = read<Record<string, unknown>>(to, 'accounts.json.gz') || {}
  const accounts = [...new Set([...Object.keys(accountsBefore), ...Object.keys(accountsAfter)])].filter((id) => !same(accountsBefore[id], accountsAfter[id]))
  if (Object.keys({ ...accountsBefore, ...accountsAfter }).length) section('Account access', accounts.length ? [`- what ${accounts.length} signed-in ${accounts.length === 1 ? 'account' : 'accounts'} may read changed`] : [])

  // A dump built before the filter probes has no record, which the engine reads in the older way.
  const filtersBefore = old<Record<string, unknown>>(from, 'filters.json.gz')
  const filtersAfter = read<Record<string, unknown>>(to, 'filters.json.gz')
  section('Filter paths', filterPaths(filtersBefore, filtersAfter))

  // Recordings on one side only are read against none on the other, so a new or dropped oracle still shows.
  if (oracles.from || oracles.to) {
    const reads = (dir: string | undefined, aligned: boolean): Array<[string, Recorded]> => (dir === undefined ? [] : (aligned ? old : read)<Array<{ request: string, as?: string, status: number, body: unknown }>>(dir, 'reads.json.gz') || []).map((entry) => [`${entry.as ? `@${entry.as} ` : ''}GET ${entry.request}`, { status: entry.status, headers: {}, body: entry.body }])
    section('Oracle reads', answers(reads(oracles.from, true), reads(oracles.to, false)))
    const writesBefore = (oracles.from && old<RecordedWrite[]>(oracles.from, 'writes.json.gz')) || []
    const writesAfter = (oracles.to && read<RecordedWrite[]>(oracles.to, 'writes.json.gz')) || []
    const scripts: string[] = []
    for (const script of writesAfter) {
      const was = writesBefore.find((candidate) => candidate.name === script.name)
      const now = script.answers.map((answer) => answer.status).join(' ')
      if (!was) scripts.push(`- New script "${script.name}": ${now}`)
      else if (was.answers.map((answer) => answer.status).join(' ') !== now) scripts.push(`- "${script.name}": ${was.answers.map((answer) => answer.status).join(' ')} to ${now}`)
    }
    for (const script of writesBefore) if (!writesAfter.some((candidate) => candidate.name === script.name)) scripts.push(`- Script "${script.name}" is gone`)
    section('Oracle writes, by status', scripts)
  }
  return `${lines.join('\n').trim()}\n`
}

/** What was recorded by type, and what changed of it, where a build may have no record. */
const byType = (before: Record<string, unknown> | undefined, after: Record<string, unknown> | undefined): { record?: string, changed: string[] } => {
  if (!before || !after) return { changed: [], ...(after ? { record: `recorded for ${Object.keys(after).length} types, where the dump had no record` } : before ? { record: 'no record, where the dump had one' } : {}) }
  return { changed: [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((type) => !same(before[type], after[type])).sort() }
}

/** What changed in `filters.json.gz`. What it holds of the fields a reader cannot see is by type too, under a key of its own. */
const filterPaths = (before: Record<string, unknown> | undefined, after: Record<string, unknown> | undefined): string[] => {
  const typesIn = (file: Record<string, unknown> | undefined) => file && Object.fromEntries(Object.entries(file).filter(([key]) => key !== HIDDEN_FIELDS))
  const hiddenIn = (file: Record<string, unknown> | undefined) => file?.[HIDDEN_FIELDS] as Record<string, unknown> | undefined
  const types = byType(typesIn(before), typesIn(after))
  const hidden = byType(hiddenIn(before), hiddenIn(after))
  return [
    ...(types.record ? [`- ${types.record[0]!.toUpperCase()}${types.record.slice(1)}`] : []),
    ...(types.changed.length ? [`- What Drupal answers a filter on changed for ${some(code(types.changed))}`] : []),
    ...(hidden.record ? [`- Fields a reader cannot see: ${hidden.record}`] : []),
    ...(hidden.changed.length ? [`- What Drupal answers a filter on a field the reader cannot see changed for ${some(code(hidden.changed))}`] : []),
  ]
}

/** What changed between two sets of recorded answers: the status changes by name, and the rest as counts. */
const answers = (from: Array<[string, Recorded]>, to: Array<[string, Recorded]>): string[] => {
  const before = new Map(from)
  const after = new Map(to)
  const gained = [...after.keys()].filter((key) => !before.has(key)).sort()
  const lost = [...before.keys()].filter((key) => !after.has(key)).sort()
  const status: string[] = []
  const bodies: string[] = []
  for (const [key, answer] of after) {
    const was = before.get(key)
    if (!was) continue
    if (was.status !== answer.status) status.push(`${key}: ${was.status} to ${answer.status}`)
    // `comparable` sets aside what Drupal salts afresh on every answer: the keys of omitted items' links.
    else if (!(themed(was.body) && themed(answer.body)) && !same(comparable(was.body), comparable(answer.body))) bodies.push(key)
  }
  const out: string[] = []
  if (gained.length) out.push(`- ${gained.length} added: ${some(code(gained))}`)
  if (lost.length) out.push(`- ${lost.length} removed: ${some(code(lost))}`)
  for (const line of status.sort().slice(0, SHOWN)) out.push(`- \`${line.split(': ')[0]}\`: ${line.split(': ').slice(1).join(': ')}`)
  if (status.length > SHOWN) out.push(`- and ${status.length - SHOWN} more status changes`)
  if (bodies.length) out.push(`- ${bodies.length} of ${after.size} answer with the same status and a different body: ${some(code(bodies.sort()))}`)
  return out
}
