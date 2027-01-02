/**
 * The write scripts: each step sent as its account, every answer recorded, and what they created deleted afterwards.
 * This is the part of a build that changes the site's content.
 */

import type { Identities } from 'decoupled-drupal-mock'
import { KEPT_HEADERS, resolve } from 'decoupled-drupal-mock/recorded-writes'
import type { Answer, RecordedWrite, Step, WriteScript } from 'decoupled-drupal-mock/recorded-writes'
import { ConfigError } from '../exit.ts'
import type { RecordContext } from '../record/context.ts'
import { isSessionToken, resourceIds } from '../record/requests.ts'
import type { SiteClient } from '../site/client.ts'
import { SiteError, StopError } from '../site/errors.ts'
import { stopOnFlood } from './flood.ts'

/** The token a script's step is sent with: none for `anonymous`, and one from the consumer that acts as any other account. */
const tokenFor = async (client: SiteClient, identities: Identities | undefined, name: string): Promise<string | undefined> => {
  if (name === 'anonymous') return undefined
  const consumer = identities?.consumers.find((candidate) => candidate.user === name && candidate.grants.includes('client_credentials'))
  if (!consumer) throw new ConfigError(`No consumer with the client credentials grant acts as "${name}".`)
  const scope = Object.keys(consumer.scopes || {})[0]
  const response = await client.request('/oauth/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'client_credentials', client_id: consumer.clientId, ...(consumer.secret ? { client_secret: consumer.secret } : {}), ...(scope ? { scope } : {}) }) })
  const granted = await response.json() as { access_token?: string }
  if (!granted.access_token) throw new SiteError(`No token for "${name}".`)
  return granted.access_token
}

/** What a script left in the Drupal, deleted before the next one reads it. A refusal stops the build: the site would keep it. */
const clean = async ({ client, log, authorized }: RecordContext, created: string[]): Promise<void> => {
  for (const path of created) {
    const response = await client.request(path, { method: 'DELETE', headers: { ...authorized() } }).catch((err: unknown) => {
      // The same error with more to say, as its class decides the exit code.
      if (err instanceof StopError) err.message += ' The script\'s content is still in the Drupal.'
      throw err
    })
    log(`  cleaned up ${path}: ${response.status}`)
    if (response.status !== 204 && response.status !== 404) throw new SiteError(`DELETE ${path} answered ${response.status}: the script's content is still in the Drupal.`)
  }
}

/** Sends a step, once its placeholders are resolved, and gives the answer as it is recorded. `asked` names the step in an error. */
const send = async (client: SiteClient, step: Step, token: string | undefined, asked: string): Promise<Answer> => {
  const headers: Record<string, string> = { accept: 'application/vnd.api+json, application/json;q=0.9, */*;q=0.8' }
  const bearer = step.bearer ?? token
  if (bearer) headers.authorization = `Bearer ${bearer}`
  let body: string | undefined
  if (step.form) { headers['content-type'] = 'application/x-www-form-urlencoded'; body = new URLSearchParams(step.form).toString() }
  else if (step.json !== undefined) { headers['content-type'] = 'application/json'; body = JSON.stringify(step.json) }
  else if (step.body !== undefined) { headers['content-type'] = 'application/vnd.api+json'; body = JSON.stringify(step.body) }
  const response = await client.request(step.path, { method: step.method, headers, ...(body !== undefined ? { body } : {}), redirect: 'manual' })
  const text = await response.text()
  stopOnFlood(asked, response.status, text)
  const type = response.headers.get('content-type') || ''
  return { status: response.status, headers: Object.fromEntries(KEPT_HEADERS.map((name) => [name, response.headers.get(name)]).filter(([, value]) => value).map(([name, value]) => [name, name === 'content-type' ? String(value).split(';')[0]!.trim() : String(value)])), body: type.includes('json') && text ? JSON.parse(text) : text }
}

/** A step with its placeholders filled in from the answers before it. */
const resolvedStep = (step: Step, answers: Answer[], context: RecordContext): Step => {
  try {
    return resolve(step, answers, resourceIds(context))
  } catch (err) {
    throw new SiteError((err as Error).message)
  }
}

/** Runs one script, and deletes what it created however it ends. */
const runScript = async (context: RecordContext, script: WriteScript, identities: Identities | undefined): Promise<Answer[]> => {
  const { client, pathOf } = context
  const answers: Answer[] = []
  const tokens = new Map<string, string | undefined>()
  const created: string[] = []
  try {
    for (const [index, step] of script.steps.entries()) {
      const as = step.as || script.as
      if (!tokens.has(as)) tokens.set(as, await tokenFor(client, identities, as))
      const answer = await send(client, resolvedStep(step, answers, context), tokens.get(as), `step ${index + 1} of the script "${script.name}" (${step.method} ${step.path})`)
      answers.push(answer)
      if (answer.status === 201 && answer.headers.location) created.push(pathOf(answer.headers.location).split('?')[0]!)
    }
  } finally {
    await clean(context, created)
  }
  return answers
}

/**
 * Runs the write scripts in order and records their answers.
 *
 * @param context - The recording, once every language is read.
 * @param scripts - The scripts.
 * @param identities - The consumers the scripts' accounts get their tokens from.
 */
export const runScripts = async (context: RecordContext, scripts: WriteScript[] | undefined, identities: Identities | undefined): Promise<void> => {
  if (!scripts?.length) return
  const recorded: RecordedWrite[] = []
  for (const script of scripts) {
    const answers = await runScript(context, script, identities)
    // The script's later steps have read the real token already.
    recorded.push({ ...script, answers: answers.map((answer, index) => (isSessionToken(script.steps[index]?.path || '') ? { ...answer, body: '<token>' } : answer)) })
    context.log(`script "${script.name}": ${answers.map((answer) => answer.status).join(' ')}`)
  }
  context.snapshot.recordOracle('writes.json.gz', recorded)
}
