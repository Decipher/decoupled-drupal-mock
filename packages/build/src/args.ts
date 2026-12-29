// The command line: which command it names, its options and the usage. It reads no file and prints nothing.
import { ConfigError } from './exit.ts'

/** Said by the usage and by `record` as it starts, until free text is searched too. */
export const SANITIZED = 'Personal values are replaced in the fields the rules know. Free text is not searched for them yet.'

export const USAGE = `Usage: decoupled-drupal-mock-crawl <command> [options]

Commands:
  record [config]  Records a site and only reads it. The config is snapshot.config.json by default.
                   ${SANITIZED}
  author <config>  Records a preset and writes to the site: it creates accounts and runs write scripts.
                   A config named without a command runs this one.

Options of author:
  --allow-production-writes  Writes to a site that may be production. No config key does this.

Options:
  --help     Prints this.
  --version  Prints the version.

Exit codes:
  0   It did what was asked.
  1   There is a mistake in the command or the config.
  2   The site refused or failed.
  4   A guard refused to go on.
  70  The tool has a bug. The error is printed in full.`

/** A mistake in the command line, which the usage is printed after. */
export class UsageError extends ConfigError {}

/** What a command line asks for. */
export type Asked = { command: 'help' } | { command: 'version' } | { command: 'record' | 'author', config: string, options: Set<string> }

/** The options of each command, besides the two that all have. */
const OPTIONS: Record<'record' | 'author', string[]> = { record: [], author: ['--allow-production-writes'] }

const isCommand = (word: string): word is keyof typeof OPTIONS => Object.hasOwn(OPTIONS, word)

/** Whether a word is a path and not a command: it has a dot or a slash, or a file has its name. */
const isPath = (word: string, exists: (path: string) => boolean): boolean => /[./\\]/.test(word) || exists(word)

/**
 * Reads a command line.
 *
 * @param argv - The arguments after the script's name.
 * @param exists - Whether a file is there.
 * @returns What it asks for.
 * @throws {UsageError} When it asks for nothing the command can do.
 */
export const readArgs = (argv: string[], exists: (path: string) => boolean): Asked => {
  const given = argv.filter((word) => word.startsWith('-'))
  // An option is named without its value, which may be a secret.
  const nameOf = (word: string): string => word.split('=')[0]!
  const options = given.map(nameOf)
  const [first, ...rest] = argv.filter((word) => !word.startsWith('-'))
  // The presets are recorded with a config and no command.
  const command = first === undefined || isCommand(first) ? first : isPath(first, exists) ? 'author' : undefined
  if (first !== undefined && !command) throw new UsageError(`Unknown command ${first}.`)
  const known = ['--help', '--version', ...(command ? OPTIONS[command] : [])]
  const unknown = options.find((option) => !known.includes(option))
  if (unknown) throw new UsageError(`${command ? `\`${command}\` does not take the option` : 'Unknown option'} ${unknown}.`)
  // Every option is a switch. One with a value, such as `=false`, would be taken for the switch being on.
  const valued = given.find((word) => word.includes('='))
  if (valued) throw new UsageError(`The option ${nameOf(valued)} takes no value.`)
  if (options.includes('--help')) return { command: 'help' }
  if (options.includes('--version')) return { command: 'version' }
  if (!command) throw new UsageError('No command was given.')
  const paths = first === command ? rest : [first!, ...rest]
  if (paths.length > 1) throw new UsageError(`\`${command}\` takes one config, and ${paths.length} were given.`)
  const config = paths[0] ?? (command === 'record' ? 'snapshot.config.json' : undefined)
  if (!config) throw new UsageError('`author` needs a config.')
  return { command, config, options: new Set(options) }
}
