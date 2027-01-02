// The steps of the wizard about what a snapshot holds: sanitizing, files, size, requests, and its name and folder.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { askedAs } from '../record/requests.ts'
import { NEVER_READ, DEFAULTS } from '../sanitize/defaults.ts'
import { matches } from '../sanitize/names.ts'
import { createPolicy, decideType } from '../sanitize/policy.ts'
import type { Policy, SanitizeRules, UsersKept } from '../sanitize/policy.ts'
import type { Draft, Session } from './session.ts'

const BRIEF = [
  'What the rules do without a word from you:',
  '  Each type keeps what a visitor reads. A type that no visitor reads anything of is left out.',
  '  Accounts are kept where kept content refers to them, with made-up names and addresses.',
  '  Messages, form submissions, orders, payments and profiles are left out.',
  '  Values that were replaced are then looked for in everything else.',
]

const KEPT_USERS: Record<UsersKept, string> = { referenced: 'the ones that kept content refers to', all: 'every one the reader gets', none: 'none of them' }

interface Personal { type: string, becomes: string, dropped: boolean }

/** The types that hold something personal by their name, and what becomes of each. */
const personalTypes = (types: string[], policy: Policy): Personal[] => types.flatMap((type): Personal[] => {
  const { action, by, kind } = decideType(policy, type)
  if (by === 'never') return [{ type, becomes: 'never read', dropped: false }]
  if (action === 'drop') return [{ type, becomes: 'left out', dropped: true }]
  return kind ? [{ type, becomes: kind === 'user' ? 'kept as you choose below' : action === 'seen' ? 'what a visitor reads is kept, with its personal fields replaced' : 'decided after reading, with its personal fields replaced', dropped: false }] : []
})

const wordsOf = (answer: string): string[] => [...new Set(answer.split(/[\s,]+/).filter(Boolean))]

/**
 * Who the mock shows unpublished content to, in the words of `docs/sanitization.md`. Both change once the engine applies
 * the rules that a snapshot has for it: the mock then shows it to the accounts whose permissions allow it.
 */
export const SHOWN_FOR_NOW = 'For now the mock also shows it to every account that signs in.'

/** Asks what to do with drafts, which only an administrator reads. */
const askUnpublished = async ({ io, questions, draft }: Session): Promise<SanitizeRules> => {
  if (!draft.access) return {}
  io.stdout(`Unpublished content can be kept. The files of the snapshot hold it for anyone who opens them. ${SHOWN_FOR_NOW}`)
  const kept = await questions.confirm('Keep unpublished content?', true) && await questions.confirm('Whoever gets the files can read every draft in them. Keep it?', false)
  io.stdout(`Unpublished content is ${kept ? 'kept' : 'left out'}.`)
  return kept ? {} : { unpublished: 'drop' }
}

const askUsers = async ({ io, questions }: Session): Promise<SanitizeRules> => {
  let keep = await questions.choose('Accounts to keep', KEPT_USERS, 'referenced')
  if (keep === 'all' && !await questions.confirm('The snapshot then has every account of the site, and not only authors. Keep all?', false)) keep = 'referenced'
  const real = keep !== 'none' && !await questions.confirm('Replace their names and addresses?', true) && await questions.confirm('The snapshot then has the real names and addresses of people. Keep them as they are?', false)
  io.stdout(`Accounts: ${KEPT_USERS[keep]}${keep === 'none' ? '' : `, with ${real ? 'their real' : 'made-up'} names and addresses`}.`)
  const users = { ...(keep === 'referenced' ? {} : { keep }), ...(real ? { anonymise: false } : {}) }
  return Object.keys(users).length ? { users } : {}
}

/** Asks which types to keep of the ones that the rules leave out, each with a warning. */
const askDropped = async ({ questions }: Session, dropped: string[]): Promise<SanitizeRules> => {
  if (!dropped.length) return {}
  const wrong = (answer: string): string | undefined => wordsOf(answer).find((type) => !dropped.includes(type))
  const named = wordsOf(await questions.text('Types to keep of the ones that are left out', { initial: '', check: (answer) => wrong(answer) && `${wrong(answer)} is not one of ${dropped.join(', ')}.` }))
  const types: NonNullable<SanitizeRules['types']> = {}
  for (const type of named) if (await questions.confirm(`${type} can hold what people entered in private. Keep it?`, false)) types[type] = 'keep'
  return Object.keys(types).length ? { types } : {}
}

/** Step 6: sanitizing. It writes only what differs from the rules. */
export const sanitizeStep = async (session: Session): Promise<void> => {
  const { io, draft } = session
  for (const line of BRIEF) io.stdout(line)
  const personal = personalTypes(Object.keys(draft.detected!.links), createPolicy({}, DEFAULTS))
  if (personal.length) io.stdout('Types of this site that look personal or secret by their name:')
  for (const { type, becomes } of personal) io.stdout(`  ${type}: ${becomes}`)
  draft.sanitize = { ...await askUnpublished(session), ...await askUsers(session), ...await askDropped(session, personal.filter(({ dropped }) => dropped).map(({ type }) => type)) }
}

/** Step 7: the public files. */
export const filesStep = async ({ questions, draft }: Session): Promise<void> => {
  draft.files = await questions.choose('Public files', { bundle: 'keeps the files that content names', placeholder: 'keeps their paths, and a stand-in for each', none: 'keeps none' }, 'bundle')
}

/** The types of content, whose name has a bundle that differs from the entity type. Configuration has none. */
const contentTypes = (types: string[]): string[] => types.filter((type) => {
  const [entity, bundle] = type.split('--')
  return bundle !== undefined && bundle !== entity && !NEVER_READ.some((pattern) => matches(pattern, type))
})

/** How many of a type are read unless another number is given. */
const MANY = 500

/** Step 8: the size. Each type that is named gets a limit, and is read newest first. */
export const sizeStep = async ({ io, questions, draft }: Session): Promise<void> => {
  const types = Object.keys(draft.detected!.links)
  io.stdout('How large the snapshot gets is not known until the site is read. A type with a lot of content can be limited to its newest resources. The mock then has shorter lists of it than the site.')
  io.stdout(`Types of content: ${contentTypes(types).join(', ') || 'none'}.`)
  const wrong = (answer: string): string | undefined => wordsOf(answer).find((pattern) => !types.some((type) => matches(pattern, type)))
  const named = wordsOf(await questions.text('Types to limit, such as node--log or comment--*', { initial: '', check: (answer) => wrong(answer) && `The site has no type ${wrong(answer)}.` }))
  const limits: NonNullable<Draft['limits']> = {}
  for (const type of named) limits[type] = { newest: Number(await questions.text(`Newest of ${type} to read`, { initial: String(MANY), check: (answer) => /^[1-9]\d{0,8}$/.test(answer) ? undefined : 'A limit is a whole number from 1 on.' })) }
  draft.limits = limits
}

/** What a read gives, or nothing when it fails. */
const readable = <T>(read: () => T): T | undefined => {
  try {
    return read()
  } catch {
    return undefined
  }
}

/** What is wrong with a file of requests. `record` signs no account in, so it takes no request that asks as one. */
const checkRequests = (path: string): string | undefined => {
  if (!path) return undefined
  const text = readable(() => readFileSync(path, 'utf8'))
  if (text === undefined) return `There is no file ${path} that can be read.`
  const asks = text.split('\n').map((line) => line.trim()).filter((line) => line && !line.startsWith('#'))
  return asks.some((line) => askedAs(line)[0]) ? `${path} has a request that asks as an account, which \`record\` does not do.` : undefined
}

/** Step 9: the requests to record, and the routes. */
export const requestsStep = async ({ io, questions, draft }: Session): Promise<void> => {
  io.stdout('The requests of a frontend can be recorded with the answers of the site, for `verify` to replay. Give a file with a path on each line.')
  draft.requests = await questions.text('File of requests', { initial: '', check: checkRequests })
  io.stdout('An endpoint of the site itself can be recorded too, such as /api/store-locator?region=all.')
  const routes: string[] = []
  for (;;) {
    const route = await questions.text(routes.length ? 'Another path' : 'Path to record', { initial: '', check: (answer) => !answer || /^\/\S*$/.test(answer) ? undefined : 'A path starts with a slash, and has no space in it.' })
    if (!route) break
    routes.push(route)
  }
  draft.routes = routes
}

/** Step 10: the name and the folder. The name is written in the snapshot, so it is not made from the host. */
export const outputStep = async ({ io, questions, draft }: Session): Promise<void> => {
  io.stdout('Whoever gets the snapshot can read its name.')
  draft.name = await questions.text('Name of the snapshot', { initial: draft.name ?? 'snapshot' })
  draft.out = await questions.text('Folder to write it to', { initial: draft.out ?? draft.name, check: (answer) => existsSync(answer) && !readable(() => readdirSync(answer)) ? `${answer} is not a folder.` : undefined })
}
