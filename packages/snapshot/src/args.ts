// The command line: which command it names, its options and the usage. It reads no file and prints nothing.
import { ConfigError } from './exit.ts'
import { sanitizedWith } from './sanitize/report.ts'

const PROFILE = `The snapshot is ${sanitizedWith('default')}.`
const REPLACED = 'Personal values are replaced in the fields the rules know, and are then looked for in the rest of it.'

/** Said by the usage and by `record` as it starts. */
export const SANITIZED = `${PROFILE} ${REPLACED}`

export const USAGE = `Usage: decoupled-drupal-mock-snapshot <command> [options]

Commands:
  init [config]    Asks about a site, writes the config for \`record\` and can start it. It needs a terminal, and only
                   reads the site. It runs when no command is given on one.
  record [config]  Records a site and only reads it. The config is snapshot.config.json by default.
                   ${PROFILE}
                   ${REPLACED}
  author <config>  Records a preset and writes to the site: it creates accounts and runs write scripts.
                   A config named without a command runs this one.
  check <snapshot> Looks for personal and secret values in the files of a finished snapshot, and prints counts. It
                   needs no config and sends no request.
  diff <old> <new> Prints what changed between two snapshots: the shape of the API first, then the content. It names
                   entities by their titles, so take care where you post it. It sends no request.
  verify <snapshot>
                   Sends the recorded requests of a snapshot to the mock, and prints where its answers differ from the
                   site's. It exits with 3 when one does. It sends the site nothing.
  pack <snapshot>  Writes a package around a snapshot, which npm installs and the mock serves as it does a preset. It
                   refuses a snapshot that is not sanitized. It publishes nothing and sends no request.
  setup [config]   Creates the client \`record\` reads as an administrator with: an OAuth scope that grants one role, and
                   a consumer. It runs the site's drush, and prints the client's secret once.
  teardown [config]
                   Removes the scope and the consumer that \`setup\` created, and nothing else.

Options of record:
  --plan    Prints what it would do and writes nothing. It asks the site for its index alone.
  --strict  Writes nothing and exits with 3 when a replaced value is left somewhere, or a rule matched nothing.

Options of check:
  --strict  Exits with 3 when it finds any.

Options of diff:
  --shape          Prints the shape alone.
  --exit-code      Exits with 1 when the shape changed.
  --format=<name>  markdown, which is the default, or json.

Options of pack:
  --name=<@scope/name>  The name of the package. It is needed, and has to have a scope.
  --version=<version>   Its version. It is the day the snapshot was recorded on by default, as 2027.3.4.
  --out=<folder>        Where it is written. It is <snapshot>.package by default, and must be new or empty.
  --registry=<url>      The registry \`npm publish\` sends it to, which must not be the public one. Without this the
                        package is private, and npm refuses to publish it.
  --with-recordings     Adds the recorded requests, which \`verify\` replays.
  --with-report         Adds the report of the recording.
  --allow-unsanitized   Packs a snapshot that is not sanitized.

Options of author:
  --allow-production-writes  Writes to a site that may be production. No config key does this.

Options of setup and teardown, which take the config \`record\` does and refuse a site that may be production:
  --site-dir=<dir>  The Composer project of the site, with drush in it.

Options of setup:
  --user=<name>     The account to read as, which has to have the role. It is needed, with --print too. No account is
                    picked for you, and it should not be user 1.
  --print           Prints the script and the drush command to run on the site's host yourself, and runs nothing.
  --role=<role>     The role to read as. It is administrator by default, and has to exist.

Options:
  --help     Prints this.
  --version  Prints the version.

Exit codes:
  0   It did what was asked.
  1   There is a mistake in the command or the config. Or the shape changed, and --exit-code was given.
  2   The site refused or failed.
  3   A check found something, and --strict was given. Or \`verify\` found an answer that differs.
  4   A guard refused to go on.
  70  The tool has a bug. The error is printed in full.`

/** A mistake in the command line, which the usage is printed after. */
export class UsageError extends ConfigError {}

/** The options a command was given, each with its value. One that takes none has an empty value. */
export type Options = ReadonlyMap<string, string>

type Command = 'init' | 'record' | 'check' | 'diff' | 'verify' | 'pack' | 'author' | 'setup' | 'teardown'

/** What a command line asks for. The config of `check`, `verify` and `pack` is the folder of a snapshot. */
export type Asked =
  | { command: 'help' }
  | { command: 'version' }
  | { command: Exclude<Command, 'diff'>, config: string, options: Options }
  | { command: 'diff', snapshots: [string, string], options: Options }

/** A value that can stand apart from its option, as it starts in a way that no path does here. */
interface Shaped { starts: RegExp, as: string }

/** Whether an option takes a value. A list has the values it may have. */
type Takes = boolean | string[] | Shaped

/** The options of each command, besides the two that all have. The `--version` of `pack` is another one, and takes a value. */
const OPTIONS: Record<Command, Record<string, Takes>> = {
  init: {},
  record: { '--plan': false, '--strict': false },
  check: { '--strict': false },
  diff: { '--shape': false, '--exit-code': false, '--format': ['markdown', 'json'] },
  verify: {},
  pack: {
    '--name': { starts: /^@/, as: '<@scope/name>' },
    '--version': { starts: /^\d+\.\d/, as: '<version>' },
    '--registry': { starts: /^https?:/, as: '<url>' },
    '--out': true,
    '--with-recordings': false,
    '--with-report': false,
    '--allow-unsanitized': false,
  },
  author: { '--allow-production-writes': false },
  setup: { '--print': false, '--site-dir': true, '--role': true, '--user': true },
  teardown: { '--site-dir': true },
}

/** What to use for an option that another command has under another name. */
const INSTEAD: Partial<Record<Command, Record<string, string>>> = {
  setup: { '--plan': 'Use --print, which prints the script and runs nothing.' },
  teardown: { '--plan': '`setup --print` says what to remove by hand, and runs nothing.' },
}

const isCommand = (word: string): word is Command => Object.hasOwn(OPTIONS, word)

/** Whether a word is a path and not a command: it has a dot or a slash, or a file has its name. */
const isPath = (word: string, exists: (path: string) => boolean): boolean => /[./\\]/.test(word) || exists(word)

/** Reads the options. A message names one without its value, which may be a secret. */
const readOptions = (words: string[], command: Command | undefined): Options => {
  const known: Record<string, Takes> = { '--help': false, '--version': false, ...(command ? OPTIONS[command] : {}) }
  const options = new Map(words.map((word) => {
    const [, name, value] = /^([^=]*)=?(.*)$/s.exec(word) as unknown as [string, string, string]
    return [name, value]
  }))
  for (const word of words) {
    const [name = '', value] = word.split(/=(.*)/s)
    if (!Object.hasOwn(known, name)) {
      const instead = command && INSTEAD[command]?.[name]
      throw new UsageError(`${command ? `\`${command}\` does not take the option` : 'Unknown option'} ${name}.${instead ? ` ${instead}` : ''}`)
    }
    const values = known[name]
    if (Array.isArray(values)) {
      if (!values.includes(value ?? '')) throw new UsageError(`The option ${name} needs a value: ${values.join(' or ')}.`)
    } else if (values && !value) throw new UsageError(`The option ${name} needs a value, as ${name}=${typeof values === 'object' ? values.as : '<value>'}.`)
    // A switch with a value, such as `=false` or an empty one, would be taken for the switch being on.
    if (!values && value !== undefined) throw new UsageError(`The option ${name} takes no value.`)
  }
  return options
}

/** Joins `--format json` into one word. Only an option whose values can be told from a path can stand apart from its value. */
const joined = (argv: string[]): string[] => {
  const all = Object.assign({}, ...Object.values(OPTIONS)) as Record<string, Takes>
  const takes = (option: string | undefined, word: string | undefined): boolean => {
    const values = all[option ?? '']
    return typeof values === 'object' && word !== undefined && (Array.isArray(values) ? values.includes(word) : values.starts.test(word))
  }
  return argv.flatMap((word, at) => takes(argv[at - 1], word) ? [] : takes(word, argv[at + 1]) ? [`${word}=${argv[at + 1]}`] : [word])
}

/**
 * Reads a command line.
 *
 * @param given - The arguments after the script's name.
 * @param exists - Whether a file is there.
 * @param onTerminal - Whether somebody can answer questions. Without a command the wizard then runs.
 * @returns What it asks for.
 * @throws {UsageError} When it asks for nothing the command can do.
 */
export const readArgs = (given: string[], exists: (path: string) => boolean, onTerminal = false): Asked => {
  const argv = joined(given)
  const [first, ...rest] = argv.filter((word) => !word.startsWith('-'))
  // The presets are recorded with a config and no command.
  const command = first === undefined ? (onTerminal ? 'init' : undefined) : isCommand(first) ? first : isPath(first, exists) ? 'author' : undefined
  if (first !== undefined && !command) throw new UsageError(`Unknown command ${first}.`)
  const options = readOptions(argv.filter((word) => word.startsWith('-')), command)
  if (options.has('--help')) return { command: 'help' }
  if (options.has('--version') && command !== 'pack') return { command: 'version' }
  if (!command) throw new UsageError('No command was given.')
  const paths = first === undefined || first === command ? rest : [first, ...rest]
  if (command === 'diff') {
    if (paths.length < 2) throw new UsageError('`diff` needs two snapshots.')
    if (paths.length > 2) throw new UsageError(`\`diff\` takes two snapshots, and ${paths.length} were given.`)
    return { command, snapshots: paths as [string, string], options }
  }
  const what = command === 'check' || command === 'verify' || command === 'pack' ? 'snapshot' : 'config'
  if (paths.length > 1) throw new UsageError(`\`${command}\` takes one ${what}, and ${paths.length} were given.`)
  const config = paths[0] ?? (command === 'author' || what === 'snapshot' ? undefined : 'snapshot.config.json')
  if (!config) throw new UsageError(`\`${command}\` needs a ${what}.`)
  return { command, config, options }
}
