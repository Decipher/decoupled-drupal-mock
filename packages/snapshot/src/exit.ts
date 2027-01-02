// The exit codes of the command, and which failure has which. This is the one place that decides it.
// It must not print anything or stop the process.
import { OffSiteError, ReadOnlyError, RequestCapError, SiteError } from './site/errors.ts'

/** The codes the command exits with. */
export const EXIT = {
  /** It did what was asked. */
  done: 0,
  /** A mistake in the command or the config. */
  mistake: 1,
  /** The shape changed, and `--exit-code` was given. It is 1 as it is for `diff` and `git diff`. */
  changed: 1,
  /** The site refused or failed. */
  site: 2,
  /** A check found something and `--strict` was given, or `verify` found an answer that differs. */
  found: 3,
  /** A guard refused to go on. */
  guard: 4,
  /** A bug in this tool. Node's own would be 1, which is a mistake here. */
  bug: 70,
} as const

/** A mistake in the command or the config, which whoever ran it can put right. */
export class ConfigError extends Error {}

/** A guard that refused to go on. */
export class GuardError extends Error {}

/** What a check found, which is a failure with `--strict` alone. */
export class StrictError extends Error {}

/** An answer of the mock that is not the site's. It fails without an option, as the command is run to know. */
export class MismatchError extends Error {}

/** A change of shape, which is a failure with `--exit-code` alone. */
export class ChangedError extends Error {}

/** What the client refuses to send. A capped run is one: it leaves no snapshot, so whatever comes after it must not run. */
const REFUSALS = [GuardError, ReadOnlyError, OffSiteError, RequestCapError]

/** A failure of the file system, such as a file that is not there. A request's and drush's are wrapped by their modules. */
const isFileError = (err: Error): boolean => 'syscall' in err

/**
 * What a failure means for whoever ran the command.
 *
 * @param err - What was thrown.
 * @returns The exit code, and what to print. A bug prints its stack, as nobody can put it right from its message.
 */
export const failureOf = (err: unknown): { code: number, message: string } => {
  if (err instanceof Error && REFUSALS.some((refusal) => err instanceof refusal)) return { code: EXIT.guard, message: err.message }
  if (err instanceof StrictError || err instanceof MismatchError) return { code: EXIT.found, message: err.message }
  if (err instanceof ChangedError) return { code: EXIT.changed, message: err.message }
  if (err instanceof SiteError) return { code: EXIT.site, message: err.message }
  if (err instanceof ConfigError || (err instanceof Error && isFileError(err))) return { code: EXIT.mistake, message: err.message }
  // The config's files are parsed with an error of their own, so this is an answer. Node's message would quote it.
  if (err instanceof SyntaxError) return { code: EXIT.site, message: 'The site gave something other than JSON where JSON was asked for.' }
  return { code: EXIT.bug, message: `This is a bug in the tool, please report it.\n${err instanceof Error ? err.stack : String(err)}` }
}
