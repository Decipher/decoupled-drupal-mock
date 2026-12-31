// The `init` command: the wizard. It asks, writes a config and hands over to `record`, which does the rest.
// It sends nothing but what `record` could, and must not reach what `record` must not.
import { existsSync } from 'node:fs'
import { ConfigError } from '../exit.ts'
import { totalsOf } from '../site/ledger.ts'
import { accessStep } from '../wizard/access-step.ts'
import { configOf, holdsSecret, variablesOf } from '../wizard/config.ts'
import { filesStep, outputStep, requestsStep, sanitizeStep, sizeStep } from '../wizard/content-steps.ts'
import type { Prompter } from '../wizard/prompt.ts'
import { Back, createQuestions } from '../wizard/questions.ts'
import { Declined } from '../wizard/session.ts'
import type { Session } from '../wizard/session.ts'
import { languagesStep, noticeStep, productionStep, siteStep } from '../wizard/site-steps.ts'
import { nameVariables, writeConfig } from '../write/config.ts'
import { recordCommand } from './record.ts'
import type { CommandIo, Environment } from './shared.ts'

export interface InitIo extends CommandIo {
  /** What asks the questions. None where there is no terminal. */
  prompter?: Prompter | undefined
}

type Step = (session: Session) => Promise<void>

/**
 * Takes the steps in order. `back` goes to the one before that asked something, as another would go straight on.
 *
 * @param session - What the steps share.
 * @param steps - The steps.
 */
const takeSteps = async (session: Session, steps: Step[]): Promise<void> => {
  const answered: number[] = []
  let at = 0
  while (at < steps.length) {
    const before = session.questions.asked()
    session.io.stdout('')
    try {
      await steps[at]!(session)
      if (session.questions.asked() > before) answered.push(at)
      at++
    } catch (err) {
      if (!(err instanceof Back)) throw err
      at = answered.pop() ?? 0
    }
  }
}

/** The environment, with the secrets that were typed. They are in it for this run alone. */
const withSecrets = ({ env, secrets }: Session): Environment => ({ ...env, ...Object.fromEntries(Object.entries(secrets).flatMap(([name, { value }]) => value ? [[name, value]] : [])) })

/** Prints how many requests the questions took. `record` counts its own. */
const printSent = ({ io, clients }: Session): void => {
  const { reads, others } = totalsOf(clients.flatMap((client) => client.ledger()))
  if (reads + others) io.stdout(`\`init\` sent ${reads} GET and HEAD requests, and ${others} token requests.`)
}

/** Step 11: writes the config, prints its plan and asks whether to record. */
const finalStep = (path: string, state: { replacing: boolean, reported: boolean }): Step => async (session) => {
  const { io, env, questions, draft, secrets } = session
  const text = `${JSON.stringify(configOf(draft), null, 2)}\n`
  const known = variablesOf(text).flatMap((name) => env[name] ?? [])
  if (holdsSecret(text, [...Object.values(secrets).map(({ value }) => value), ...known])) {
    throw new ConfigError('One of the answers has a secret in it, so nothing was written. Run `init` again and give that answer without it.')
  }
  writeConfig(path, text, state.replacing)
  state.replacing = true
  io.stdout(`Wrote ${path}.`)
  const example = nameVariables(path, variablesOf(text))
  io.stdout(example.written ? `Wrote ${example.path}.` : `${example.path} has what it needs, and was left as it is.`)
  io.stdout('A path in the config is taken from the folder that a command runs in. Run `record` in this folder.')
  if (!state.reported) printSent(session)
  state.reported = true
  if (draft.secretMissing) {
    io.stdout(`Set what ${example.path} names, then run \`record ${path} --plan\`.`)
    return
  }
  io.stdout('')
  await recordCommand(path, withSecrets(session), io, new Map([['--plan', '']]))
  io.stdout('')
  if (await questions.confirm('Record now?', !draft.access)) await recordCommand(path, withSecrets(session), io, new Map())
  else io.stdout(`Run \`record ${path}\` when you are ready.`)
}

/**
 * Runs `init [config]`.
 *
 * @param path - The file to write.
 * @param env - The environment, where a secret can be set already.
 * @param io - Where lines are printed, and what asks the questions.
 * @throws {ConfigError} When there is no terminal to ask on.
 */
export const initCommand = async (path: string, env: Environment, io: InitIo): Promise<void> => {
  if (!io.prompter) throw new ConfigError('`init` asks questions, and there is no terminal to ask them on. An unattended run uses `record <config>`.')
  const secrets: Session['secrets'] = {}
  const questions = createQuestions(io.prompter, io.stdout, (answer) => holdsSecret(JSON.stringify(answer), Object.values(secrets).map(({ value }) => value)))
  const session: Session = { questions, io, env, draft: {}, secrets, clients: [] }
  const state = { replacing: existsSync(path), reported: false }
  try {
    await takeSteps(session, [noticeStep(path, state.replacing), siteStep, productionStep, languagesStep, accessStep, sanitizeStep, filesStep, sizeStep, requestsStep, outputStep, finalStep(path, state)])
  } catch (err) {
    if (!state.reported) printSent(session)
    if (!(err instanceof Declined)) throw err
    io.stdout(err.message)
  }
}
