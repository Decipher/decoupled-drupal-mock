// The step of the wizard about who the site is read as, and the test of that access.
import { checkValues } from '../config/values.ts'
import { mayBeProduction } from '../production.ts'
import type { BuildAccess } from '../site/token.ts'
import { commandLine } from '../version.ts'
import { testAccess } from './access.ts'
import { mendable, openSite } from './session.ts'
import type { Session, WrittenAccess } from './session.ts'

/** The variables that the config names for each secret. */
const CLIENT_SECRET = 'SNAPSHOT_CLIENT_SECRET'
const ACCESS_TOKEN = 'SNAPSHOT_ACCESS_TOKEN'

/** The client id and the scope that `setup` gives where a config names none. */
const CLIENT = 'snapshot'

const LEVELS = { visitor: 'reads what the public reads, and needs nothing on the site', administrator: 'reads what the public does not as well, and needs an OAuth client or a token' }

const WAYS = { client: 'an OAuth client with a secret, as `setup` makes one', token: 'a token that you have, which cannot be renewed', how: 'show me how to make a client' }

const HOW = [
  'The site needs Simple OAuth 6, Consumers and a key pair. It also needs an account with the role administrator, made for this. Do not use user 1.',
  'Choose `client` here and leave the secret empty. The config is then written, and `setup` reads the address of the site from it:',
  `  1. Run \`${commandLine('setup --user=<name> --site-dir=<folder of the site>')}\` with that config. It writes to the site, so it refuses one that may be production.`,
  `     For a site on another host, \`${commandLine('setup --user=<name> --print')}\` prints a script to read and run there.`,
  `  2. It prints the secret once. Set it as ${CLIENT_SECRET} in the environment.`,
  `  3. Run \`${commandLine('record --plan')}\`, which tries the client. Run \`${commandLine('teardown')}\` when you need it no more.`,
]

/** Why the config could not be used with a credential for its site, or nothing. */
const refusalOf = (baseUrl: string): string | undefined => {
  try {
    checkValues({ baseUrl, auth: { token: 'any' } })
    return undefined
  } catch (err) {
    return mendable(err)
  }
}

/** Asks whether to read as an administrator after all, by the name of the host where it may be production. */
const isSure = async ({ io, questions, draft }: Session): Promise<boolean> => {
  const refusal = refusalOf(draft.baseUrl!)
  if (refusal) {
    io.stdout(refusal)
    return false
  }
  io.stdout('An administrator reads drafts, accounts and other content that the public does not. Whoever holds the files of the snapshot can read what it keeps of them.')
  if (!mayBeProduction(draft.baseUrl!)) return questions.confirm('Read as an administrator?', false)
  const { hostname } = new URL(draft.baseUrl!)
  io.stdout(`The site may be production, and \`record\` refuses to read one as an administrator unless the config allows it.`)
  const typed = await questions.text(`Type ${hostname} to allow it`, { initial: '' })
  if (typed !== hostname) return false
  draft.allowProduction = true
  return true
}

/**
 * Gets a secret from the environment, or asks for it. It is kept for this run alone. One that was typed for other
 * addresses is asked for again, as whoever is at the new ones must not get it.
 */
const secretOf = async ({ io, env, questions, secrets, known }: Session, variable: string, what: string, place: string): Promise<string | undefined> => {
  if (secrets[variable]?.place !== place) delete secrets[variable]
  const set = secrets[variable]?.value ?? env[variable]
  if (set) {
    known.add(set)
    io.stdout(`The ${what} is taken from ${variable}.`)
    return set
  }
  io.stdout(`The config names the ${what} as \${${variable}}, and no file gets its value. Leave it empty to set it later.`)
  const typed = await questions.secret(`The ${what}, which is not shown`)
  if (!typed) return undefined
  known.add(typed)
  secrets[variable] = { value: typed, place }
  return typed
}

/** What the config says of an access, and the same with its secret in place where that is known. */
interface Asked { written: WrittenAccess, usable: BuildAccess | undefined, variable: string, place: string }

const askClient = async (session: Session): Promise<Asked> => {
  const { questions, draft } = session
  const tokenUrl = await questions.text('Token URL', {
    initial: `${draft.baseUrl}/oauth/token`,
    check: (given) => {
      try {
        checkValues({ baseUrl: draft.baseUrl!, auth: { tokenUrl: given, clientId: '', clientSecret: '' } })
        return undefined
      } catch (err) {
        return mendable(err)
      }
    },
  })
  const clientId = await questions.text('Client id', { initial: CLIENT })
  const scope = await questions.text('Scope', { initial: CLIENT })
  // The token that the secret gets is sent to the site.
  const place = `${draft.baseUrl} ${tokenUrl}`
  const secret = await secretOf(session, CLIENT_SECRET, 'secret of the client', place)
  const client = { tokenUrl, clientId, scope }
  return { written: { level: 'administrator', ...client, clientSecret: `\${${CLIENT_SECRET}}` }, usable: secret ? { ...client, clientSecret: secret } : undefined, variable: CLIENT_SECRET, place }
}

const askToken = async (session: Session): Promise<Asked> => {
  const place = session.draft.baseUrl!
  const token = await secretOf(session, ACCESS_TOKEN, 'token', place)
  return { written: { level: 'administrator', token: `\${${ACCESS_TOKEN}}` }, usable: token ? { token } : undefined, variable: ACCESS_TOKEN, place }
}

const askWay = async (session: Session): Promise<Asked> => {
  for (;;) {
    const way = await session.questions.choose('How', WAYS, 'client')
    if (way === 'client') return askClient(session)
    if (way === 'token') return askToken(session)
    for (const line of HOW) session.io.stdout(line)
  }
}

/** Tries an access, and prints what came of it. */
const isOfUse = async (session: Session, auth: BuildAccess): Promise<boolean> => {
  const { io, draft } = session
  try {
    checkValues({ baseUrl: draft.baseUrl!, auth })
    const { passed, lines } = await testAccess(openSite(session, draft.baseUrl!, auth), { languages: draft.languages! }, draft.detected!.links['user--user'])
    for (const line of lines) io.stdout(line)
    return passed
  } catch (err) {
    io.stdout(mendable(err))
    return false
  }
}

const AGAIN = { again: 'give the access again', keep: 'write it as it is', visitor: 'read as a visitor' }

/** Step 5: the access level. An administrator's is tried with one token and one account. */
export const accessStep = async (session: Session): Promise<void> => {
  const { io, questions, draft, secrets } = session
  Object.assign(draft, { access: undefined, allowProduction: undefined, secretMissing: undefined })
  if (await questions.choose('Access level', LEVELS, 'visitor') === 'visitor') return
  if (!await isSure(session)) {
    io.stdout('The site is read as a visitor.')
    return
  }
  for (;;) {
    const { written, usable, variable, place } = await askWay(session)
    if (!usable) io.stdout(`The access was not tried. Set ${variable} before you record.`)
    const then = !usable || await isOfUse(session, usable) ? 'keep' : await questions.choose('What now', AGAIN, 'again')
    if (then === 'visitor') {
      draft.allowProduction = undefined
      return
    }
    if (then === 'keep') {
      Object.assign(draft, { access: written, secretMissing: !usable })
      return
    }
    // A secret that did not work is asked for again.
    secrets[variable] = { value: '', place }
  }
}
