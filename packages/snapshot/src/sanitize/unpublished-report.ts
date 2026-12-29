// What the report says of unpublished content: its shape, the warnings it leads to and its part of the Markdown. It has
// names and counts. What it is made from is gathered by record/unpublished-report.ts.
import { ANY_UNPUBLISHED } from './unpublished.ts'

/** The unpublished copies of a type that the snapshot has. */
export interface UnpublishedType {
  type: string
  /** How many resources have an unpublished copy. */
  resources: number
  /** How many copies there are by the language each is in, which is not always the one of the list it is in. */
  copies: Record<string, number>
  /** Whether the snapshot has rules for who reads them. */
  rules: boolean
}

/** What the report has of unpublished content. */
export interface UnpublishedReport {
  setting: 'roles' | 'drop'
  /** Whether the site was read as an administrator. The setting does nothing for a visitor. */
  administrator: boolean
  /** The entity types that the config adds alternatives for. */
  added: string[]
  /** What showed that the site has Content Moderation. Nothing did when it is empty. */
  moderation: string[]
  /** The release of core that the site has, and the one whose answers the rules are from. */
  core: string
  probed: string
  types: UnpublishedType[]
  /** The published parts that were kept with the unpublished content they belong to, by type. */
  parts: Array<{ type: string, count: number }>
  /** The types that lost their unpublished resources as no rule covers them. */
  uncovered: Array<{ type: string, left: number, keepWith: string }>
  /** The types with unpublished content that were left out whole, as no rule names them and a visitor reads nothing of them. */
  leftWhole: Array<{ type: string, read: number, unpublished: number }>
  nodeAccess: {
    /** The modules that decide who reads a node. */
    modules: string[]
    /** Whether there was a module list to look in. */
    checked: boolean
    setting: 'drop' | 'keep'
    /** How many unpublished nodes were left out for them. */
    left: number
  }
  /** The permissions of the site's roles, held against the rules in the snapshot. There are none without such rules. */
  permissions: {
    /** Whether a role was read. */
    checked: boolean
    /** The ones that a role holds and the rules go by. */
    understood: string[]
    /** The ones that a role holds, that no rule uses and whose names may be about reading what is unpublished. */
    unknown: Array<{ permission: string, roles: string[] }>
  }
  /** Whether a rule is for the author of a resource and no account was kept that could be one. */
  noAuthor: boolean
}

const code = (text: string): string => `\`${text}\``

/** Names in a sentence. */
const listed = (names: string[]): string => names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`

/** What there is to say of the modules that decide who reads a node. */
const nodeAccessWarnings = ({ setting, types, leftWhole, nodeAccess: { modules, checked, setting: beside, left } }: UnpublishedReport): string[] => {
  const keepsNodes = types.some(({ type }) => type.startsWith('node--'))
  const others = leftWhole.some(({ type }) => type.startsWith('node--')) ? ', beside the ones of types that are left out whole' : ''
  const start = `The module list names ${listed(modules)}. Such a module decides who reads a node, and`
  return [
    ...(modules.length && setting !== 'drop' && beside === 'drop' && (left || !keepsNodes) ? [`${start} a snapshot cannot hold its rules. Unpublished nodes left out: ${left}${others}. Set \`sanitize.unpublishedWithNodeAccess\` to \`keep\` to keep them with the built-in rules.`] : []),
    ...(modules.length && keepsNodes ? [`${start} the snapshot has the built-in rules for the unpublished ones that it holds. The site can refuse a node that the mock shows, and the other way around.`] : []),
    ...(!checked && keepsNodes ? ['The config names no module with its version, so nothing tells whether the site has one that decides who reads a node, such as Group. The rules for unpublished nodes can then differ from the site\'s. Set `composerDir`, or list the modules in `drupal.modules`.'] : []),
  ]
}

/** The types whose unpublished content no setting for it reached. */
const leftWholeLines = ({ leftWhole }: UnpublishedReport): string[] => leftWhole.length
  ? [`Types left out whole, as a visitor reads nothing of them, that have unpublished content: ${leftWhole.map(({ type, read, unpublished }) => `${type} (${unpublished} of ${read})`).join(', ')}. \`sanitize.unpublished\` keeps none of it. Set a type to \`permitted\` in \`sanitize.types\` to have it follow that setting.`]
  : []

/**
 * What the operator has to know of unpublished content before the snapshot is shared.
 *
 * @param report - What the report has of it.
 */
export const unpublishedWarnings = (report: UnpublishedReport): string[] => {
  const { setting, types, parts, permissions: { unknown } } = report
  const count = types.reduce((sum, { resources }) => sum + resources, 0)
  const ruleless = types.filter(({ rules }) => !rules).map(({ type }) => type)
  const held = `Unpublished resources in the snapshot: ${count}.`
  return [
    ...(count ? [setting === 'drop'
      ? `${held} \`sanitize.unpublished\` is \`drop\`, which is the default, and they stay as they are published in another language or as the config keeps their type. Whoever has the files can read them. Set a type to \`drop\` to leave all of it out.`
      : `${held} Whoever has the files can read them, whatever the rules say. Set \`sanitize.unpublished\` to \`drop\` to leave them out.`] : []),
    ...(ruleless.length ? [`No rule says who reads the unpublished resources of these types, which the config keeps: ${ruleless.join(', ')}. The mock shows them to any account that signs in.`] : []),
    ...(parts.length ? [`Parts of unpublished content in the snapshot: ${parts.reduce((sum, { count: some }) => sum + some, 0)}, of ${listed(parts.map(({ type }) => type))}. No rule says who reads them, so an account that the rules refuse the content can still get a part by its id.`] : []),
    ...(unknown.length ? [`No rule in the snapshot uses these permissions, which roles of the site hold and whose names are like those for reading unpublished content: ${unknown.map(({ permission }) => code(permission)).join(', ')}. The rules can let an account read less than the site does, or more. Add one that lets an account read such content to \`sanitize.unpublished\`.`] : []),
    ...leftWholeLines(report),
    ...nodeAccessWarnings(report),
  ]
}

/** Whether it was kept, and what decided that. A visitor reads none, so there is nothing to say then. */
const settingLines = ({ administrator, setting }: UnpublishedReport): string[] => {
  if (!administrator) return []
  return [setting === 'drop'
    ? 'Unpublished content is left out by default. Set `sanitize.unpublished` to `roles` to keep it, with the rules for who reads it.'
    : 'The config turned this on with `sanitize.unpublished`. Whoever gets the snapshot can read every draft in it.']
}

/** What the roles of the site hold, and what the rules make of it. */
const permissionLines = ({ checked, understood, unknown }: UnpublishedReport['permissions'], table: (heads: string[], rows: string[][], none: string) => string[]): string[] => [
  !checked
    ? 'No role was read, so nothing tells which permissions the site gives.'
    : understood.length ? `Roles of the site hold these permissions, which the rules go by: ${understood.map(code).join(', ')}.` : 'No role that was read lists a permission that the rules go by.',
  ...(unknown.length ? [
    'No rule uses these permissions, and their names are like those for reading unpublished content. The rules can let an account read less than the site does, or more.',
    ...table(['Permission', 'Roles that hold it'], unknown.map(({ permission, roles }) => [code(permission), roles.map(code).join(', ')]), ''),
  ] : []),
]

/** The part of the report on unpublished content, as lines of Markdown. */
export const unpublishedLines = (report: UnpublishedReport, table: (heads: string[], rows: string[][], none: string) => string[]): string[] => {
  const { added, moderation, core, probed, types, parts, uncovered, nodeAccess: { modules, checked }, permissions, noAuthor } = report
  return [
    '## Unpublished content', ...settingLines(report), 'A copy counts for the language that it is written in. The rules say who reads one on the site.',
    ...table(['Type', 'Unpublished copies', 'Rules for who reads them'], types.map(({ type, copies, rules }) => [code(type), Object.entries(copies).map(([langcode, count]) => `${count} ${langcode}`).join(', '), rules ? 'in the snapshot' : 'none']), 'None is in the snapshot.'),
    ...(types.some(({ rules }) => rules) ? [
      `The rules are from the answers of Drupal ${probed}${core === probed ? '' : `, and the site has ${core}`}.`,
      moderation.length ? `The site has Content Moderation: ${listed(moderation)}.` : `Content Moderation was not found, so no rule is for the permission ${code(ANY_UNPUBLISHED)}.`,
      ...(added.length ? [`The config adds to the rules for: ${added.join(', ')}.`] : []),
      ...permissionLines(permissions, table),
    ] : []),
    ...(parts.length ? [
      'These parts were kept with the unpublished content that they belong to. They are published, and a visitor does not read them. No rule says who reads a part. An account that the rules refuse the content can still get a part of it by its id.',
      ...table(['Type', 'Parts kept'], parts.map(({ type, count }) => [code(type), String(count)]), ''),
    ] : []),
    ...(noAuthor ? ['No account was kept, so none is the author of anything. A rule for the author of a resource holds for nobody.'] : []),
    ...leftWholeLines(report),
    ...nodeAccessWarnings(report),
    ...(checked && !modules.length ? ['No node access module is in the module list.'] : []),
    ...(uncovered.length ? ['No rule covers the unpublished resources of these types, so they were left out.', ...table(['Type', 'Left out', 'Setting that keeps them without a rule'], uncovered.map(({ type, left, keepWith }) => [code(type), String(left), code(keepWith)]), '')] : []),
  ]
}
