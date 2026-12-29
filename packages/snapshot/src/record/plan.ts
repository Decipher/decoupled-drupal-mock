/**
 * The plan of a recording: what it would read, keep and write. It asks the site for the index of each language, and
 * checks the token with it. It reads no content and writes nothing.
 */

import { DEFAULTS } from '../sanitize/defaults.ts'
import { matches } from '../sanitize/names.ts'
import { createPolicy, decideType } from '../sanitize/policy.ts'
import type { Policy } from '../sanitize/policy.ts'
import { nodeAccessIn } from '../sanitize/unpublished.ts'
import { sanitizedWith } from '../sanitize/report.ts'
import { MOST_REQUESTS } from './gaps.ts'
import type { ClientSetup, GivenOptions, RecordOptions } from './context.ts'
import { openClient, pathsOn } from './context.ts'
import { limitOf, limitText } from './limits.ts'
import { linksOf, notAType, readIndexes } from './indexes.ts'
import { settleLanguages } from './languages.ts'
import { checkToken } from './reader.ts'
import { whyOf } from './report.ts'
import { skippedTypes, whySkipped } from './skip-types.ts'

const USERS = { referenced: 'the ones that kept content refers to', all: 'all of them', none: 'none' } as const

/** What happens to one type, as far as its name tells. */
const typeLine = (policy: Policy, skipTypes: string[], type: string): string => {
  if (skipTypes.some((pattern) => matches(pattern, type))) return `  ${type}: drop, ${whySkipped(type)}`
  const decision = decideType(policy, type)
  return `  ${type}: ${decision.action ? `${decision.action}, ${whyOf(decision)}` : 'decided after reading'}`
}

/** How much is read of a type, where the config limits it. */
const limitPart = (limits: GivenOptions['limits'], type: string): string => {
  const limit = limitOf(limits, type)
  return limit ? `, the ${limitText(limit)} at most` : ''
}

/** What becomes of unpublished content, as far as the config and the module list tell. */
const unpublishedLines = ({ unpublished, unpublishedWithNodeAccess }: Policy, { drupal: { modules }, modulesUnknown }: GivenOptions): string[] => {
  if (unpublished === 'drop') return ['Unpublished content: left out, unless it is published in another language or a rule keeps its type.']
  const added = typeof unpublished === 'string' ? [] : Object.keys(unpublished)
  const found = nodeAccessIn(modules)
  return [
    `Unpublished content: that of nodes, media, content blocks and terms is kept, with the rules for who reads it${added.length ? ` and what the config adds to them for ${added.join(', ')}` : ''}. That of any other type is left out, unless a rule keeps the type.`,
    ...(found.length ? [`Unpublished nodes: ${unpublishedWithNodeAccess === 'keep' ? 'kept' : 'left out unless a rule keeps their type'}. The module list names ${found.join(', ')}, which decides who reads a node.`] : []),
    ...(modulesUnknown ? ['Unpublished nodes: the config names no module with its version, so nothing tells whether the site has one that decides who reads a node.'] : []),
  ]
}

/** What becomes of the public files. */
const filesLine = ({ files: { mode = 'bundle', maxFileBytes, maxTotalBytes } = {} }: RecordOptions): string => {
  if (mode === 'none') return 'Files: none, as `files.mode` is `none`.'
  if (mode === 'placeholder') return 'Files: a placeholder for each public file that kept content names, without its bytes.'
  const limits = [...(maxFileBytes === undefined ? [] : [`over ${maxFileBytes} bytes`]), ...(maxTotalBytes === undefined ? [] : [`past ${maxTotalBytes} bytes in all`])]
  return `Files: the public files that kept content names are bundled.${limits.length ? ` One ${limits.join(' or ')} gets a placeholder.` : ''}`
}

/** The families of requests a recording sends. */
const familyLines = ({ languages, auth, drupal, sanitize, hiddenFields, routes = [], oracle = [], files }: RecordOptions, types: number): string[] => {
  const count = Object.keys(languages).length
  return [
    `  The collections of ${types} types in ${count === 1 ? 'one language' : `${count} languages`}, ${auth ? 'as the administrator and as a visitor' : 'as a visitor'}`,
    ...(drupal.jsonapiDebug ? [] : [`  Parts of a list with resources that the reader may not see, where the site does not name them. How many cannot be told before, and it is ${MOST_REQUESTS} at most for a type in one language, and ${MOST_REQUESTS} more in the order of its id`]),
    '  Each account that is kept, by its id',
    `  A filter by each field of a type${hiddenFields ? ', and by the fields a reader cannot see' : ''}`,
    '  Decoupled Router, for each path of the content',
    ...(auth && sanitize ? ['  Decoupled Router with the token as well, for each path of the unpublished content that is kept, and one such resource of each type as a visitor'] : []),
    '  The menus, the views and the decoupled settings, and the content API of Canvas Headless where the site has it',
    ...(routes.length ? [`  Paths of \`routes\`: ${routes.length}`] : []),
    ...(oracle.length ? [`  Lines of the requests file: ${oracle.length}`] : []),
    ...((files?.mode ?? 'bundle') === 'bundle' ? ['  The public files that the content names, without credentials'] : []),
  ]
}

/**
 * Finds out what a recording would do.
 *
 * @param given - What it is to record.
 * @param setup - What its client may send.
 * @param warnings - What the command warns of.
 * @returns The plan, a line for each thing.
 */
export const planOf = async (given: GivenOptions, setup: ClientSetup, warnings: string[]): Promise<string[]> => {
  const { sanitize, auth } = given
  const skipTypes = skippedTypes(given.skipTypes)
  // A rule with a mistake is refused before anything is sent, as it is by a recording.
  const policy = sanitize && createPolicy(sanitize, DEFAULTS)
  const client = openClient(given, setup)
  await client.requestToken()
  const pathOf = pathsOn(given.baseUrl.replace(/\/+$/, ''))
  const options = await settleLanguages({ client, pathOf, log: given.log ?? console.log }, given)
  const { languages } = options
  const indexes = await readIndexes(client, languages)
  if (auth) await checkToken({ client, options, authorized: client.authorized })
  const links = Object.entries(languages).map(([langcode, prefix]) => linksOf(indexes[langcode]!, langcode, prefix ? `/${prefix}` : '', pathOf))
  const types = [...new Set(links.flatMap((link) => Object.keys(link.types)))].sort()
  const others = [...new Set(links.flatMap((link) => link.others))].sort()
  const read = types.filter((type) => !skipTypes.some((pattern) => matches(pattern, type)) && !(policy && decideType(policy, type).action === 'drop'))
  return [
    'This is a plan. Nothing but the index was read, and nothing is written.',
    `Site: ${options.baseUrl}`,
    `Read as: ${auth ? 'an administrator, then a visitor' : 'a visitor'}`,
    `Languages: ${Object.keys(languages).join(', ')}`,
    `Snapshot: ${options.out}`,
    ...(policy
      ? [
          `The snapshot would be ${sanitizedWith('default')}.`,
          `Report: ${options.out}.report`,
          `Accounts: ${USERS[policy.users.keep]}${policy.users.named.length ? `, and ${policy.users.named.length} that the config names` : ''}. ${policy.users.anonymise ? 'Their names and addresses are replaced.' : 'They keep their names and addresses.'}`,
          ...unpublishedLines(policy, options),
        ]
      : ['Nothing is sanitized.']),
    filesLine(options),
    ...(policy ? [policy.files.hashNames ? 'File names: a hash takes the place of each.' : 'File names: kept.'] : []),
    ...(policy?.unreferenced === 'drop' ? ['Parts of content that nothing kept refers to: left out.'] : []),
    ...(policy?.unreferencedRevisions === 'drop' ? ['Parts of content at another revision than the one that is referred to: left out.'] : []),
    `Types: ${types.length}`,
    ...types.map((type) => `${policy ? typeLine(policy, skipTypes, type) : `  ${type}`}${read.includes(type) ? limitPart(given.limits, type) : ''}`),
    ...(others.length ? [`Other links of the index: ${others.length}`, ...others.map(notAType)] : []),
    'Requests it would send:',
    ...familyLines(options, read.length),
    ...(warnings.length ? ['Warnings:', ...warnings.map((warning) => `  ${warning}`)] : []),
  ]
}
