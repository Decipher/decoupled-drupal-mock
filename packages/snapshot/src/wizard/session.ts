// What the steps of the wizard share: the answers so far, the way to ask, and the way to the site.
// Every request goes through the client that `record` uses, with the politeness it would use.
import type { CommandIo, Environment } from '../commands/shared.ts'
import { politenessOf } from '../commands/politeness.ts'
import type { TypeLimit } from '../record/limits.ts'
import type { FilesMode } from '../record/public-files.ts'
import { openClient } from '../record/context.ts'
import type { SanitizeRules } from '../sanitize/policy.ts'
import { SiteError, StopError, TokenRefusedError } from '../site/errors.ts'
import type { SiteClient } from '../site/client.ts'
import type { BuildAccess } from '../site/token.ts'
import { ConfigError } from '../exit.ts'
import type { Detected } from './detect.ts'
import type { Questions } from './questions.ts'

/** What the config says of the access. A secret is here as a reference to the environment. */
export type WrittenAccess = { level: 'administrator' } & BuildAccess

/** The answers, as far as they were given. */
export interface Draft {
  baseUrl?: string | undefined
  detected?: Detected | undefined
  composerDir?: string | undefined
  drupal?: { core?: string, profile?: string, modules?: Record<string, string> } | undefined
  languages?: Record<string, string> | undefined
  defaultLanguage?: string | undefined
  access?: WrittenAccess | undefined
  allowProduction?: true | undefined
  /** Whether a secret that the config refers to is not known here, so nothing can be read with it yet. */
  secretMissing?: boolean | undefined
  sanitize?: SanitizeRules | undefined
  files?: FilesMode | undefined
  limits?: Record<string, TypeLimit> | undefined
  requests?: string | undefined
  routes?: string[] | undefined
  name?: string | undefined
  out?: string | undefined
}

/** A secret that was typed, and the addresses it was typed for. One that did not work there is empty. */
export interface TypedSecret { value: string, place: string }

export interface Session {
  questions: Questions
  io: CommandIo
  env: Environment
  /** The answers. Each step sets its own. */
  draft: Draft
  /** The secrets that were typed, by the variable that the config names. They are never written. */
  secrets: Record<string, TypedSecret>
  /** Every secret that was typed or taken from the environment, whatever became of it. No answer and no file may hold one. */
  known: Set<string>
  /** Every client that was used, for counting what was sent. */
  clients: SiteClient[]
}

/** Thrown when the answer is not to go on. Nothing is written after it. */
export class Declined extends Error {}

/** Opens a client for the site of the draft. It asks for each URL once. */
export const openSite = ({ io, clients }: Session, baseUrl: string, auth?: BuildAccess): SiteClient =>
  openClient({ baseUrl, politeness: { ...politenessOf({ baseUrl }), askOnce: true }, ...(auth ? { auth } : {}) }, { mode: 'read-only', sleep: io.sleep, started: (client) => { clients.push(client) } })

/**
 * Gives the message of a failure that another answer can put right. Any other goes on, such as a rule that says to
 * leave the site alone.
 *
 * @param err - What was thrown.
 */
export const mendable = (err: unknown): string => {
  if (err instanceof ConfigError || err instanceof TokenRefusedError || (err instanceof SiteError && !(err instanceof StopError))) return err.message
  throw err
}
