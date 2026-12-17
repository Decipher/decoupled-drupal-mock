/**
 * The one parser every command uses: the engine's `decoupled-drupal-mock`, each preset package's own command, and
 * `serveCommand` and `daemonCommand` when they are called alone. An option a command does not take is refused by name,
 * so a mistyped one never goes unnoticed, and `--help` or `-h` asks for the usage wherever it comes.
 */

/** The options a command takes: each that takes a value, with what to say when it has none, and each that stands alone. */
export interface OptionSpec {
  values: Readonly<Record<string, string>>
  flags: readonly string[]
}

/** The options `serve` takes after the preset, which a preset package's own command takes too. */
export const serveOptions = '[--port 3005] [--host 127.0.0.1] [--base-url <url>] [--quiet] [--no-cors] [--cors-credentials [--cors-origin <origin>]] [--control] [--jsonapi-debug] [--extension <file>] [--overlay <file>]'

/** The options `start`, `status` and `stop` take, beside the ones `serve` takes. */
export const daemonOptions = '[--pid-file <file>] [--ready-timeout 30]'

/** What `serve` takes. */
export const serveSpec: OptionSpec = {
  values: {
    'port': '--port names a port: --port 3005',
    'host': '--host names an address to listen on: --host 127.0.0.1',
    'base-url': '--base-url names the address the answers link to: --base-url http://localhost:3005',
    'cors-origin': '--cors-origin names an origin: --cors-origin http://localhost:3000',
    'extension': '--extension names a file: --extension ./my-extension.mjs',
    'overlay': '--overlay names an overlay file: --overlay ./overlays/my-patch.json.gz',
  },
  flags: ['quiet', 'no-cors', 'cors-credentials', 'control', 'jsonapi-debug'],
}

/**
 * What `start`, `status` and `stop` take. `start` passes the options `serve` takes on to its server. `status` and
 * `stop` read the port and the pid file, and take the rest too, so a script can give all three the same options.
 */
export const daemonSpec: OptionSpec = {
  values: {
    ...serveSpec.values,
    'pid-file': '--pid-file names a file: --pid-file ./mock.pid',
    'ready-timeout': '--ready-timeout is a number of seconds: --ready-timeout 30',
  },
  flags: serveSpec.flags,
}

/** A command's arguments, read. */
export interface Args {
  /** Whether `--help` or `-h` was given. */
  help: boolean
  /** The arguments that are not options, in the order given. */
  positionals: string[]
  /** The options with their values, in the order given, to pass on to another command. */
  options: string[]
  /** What is wrong with the first option that is wrong: one the command does not take, or one with no value. */
  error: string | undefined
  /** The first value given for an option, or the fallback. */
  value: (name: string, fallback: string) => string
  /** Every value given for an option, in order. */
  values: (name: string) => string[]
  /** Whether an option that stands alone was given. */
  flag: (name: string) => boolean
}

/**
 * Reads a command's arguments. An option's value is the argument after it, unless that starts with `--` or is `-h`.
 *
 * @param argv - The arguments.
 * @param spec - The options the command takes.
 * @param hint - What to add to the message for an option the command does not take, such as where to find the usage.
 */
export const parseArgs = (argv: string[], spec: OptionSpec, hint?: string): Args => {
  const positionals: string[] = []
  const options: string[] = []
  const given = new Map<string, string[]>()
  let help = false
  let error: string | undefined
  for (let index = 0; index < argv.length; index++) {
    const argument = argv[index]!
    if (argument === '--help' || argument === '-h') {
      help = true
      continue
    }
    if (!argument.startsWith('-')) {
      positionals.push(argument)
      continue
    }
    const name = argument.slice(2)
    if (argument.startsWith('--') && spec.flags.includes(name)) {
      given.set(name, [...given.get(name) ?? [], ''])
      options.push(argument)
      continue
    }
    if (!argument.startsWith('--') || !Object.prototype.hasOwnProperty.call(spec.values, name)) {
      error ??= hint ? `Unknown option ${argument}. ${hint}` : `Unknown option ${argument}.`
      continue
    }
    const next = argv[index + 1]
    // `-h` asks for help, so it is never an option's value and the loop reads it next.
    if (next === undefined || next.startsWith('--') || next === '-h') {
      error ??= spec.values[name]
      continue
    }
    given.set(name, [...given.get(name) ?? [], next])
    options.push(argument, next)
    index++
  }
  return {
    help,
    positionals,
    options,
    error,
    value: (name, fallback) => given.get(name)?.[0] ?? fallback,
    values: (name) => given.get(name) ?? [],
    flag: (name) => given.has(name),
  }
}

/**
 * Reads the options of a command called alone, which takes no other arguments. `--help` prints the usage and ends the
 * process with status 0. A mistake is printed and ends it with status 1.
 *
 * @param argv - The options.
 * @param spec - The options the command takes.
 * @param usage - What `--help` prints.
 */
export const readOptions = (argv: string[], spec: OptionSpec, usage: string): Args => {
  const args = parseArgs(argv, spec)
  if (args.help) {
    console.log(usage)
    return process.exit(0)
  }
  const wrong = args.error ?? (args.positionals.length ? `Unknown argument ${args.positionals[0]}.` : undefined)
  if (wrong) {
    console.error(wrong)
    return process.exit(1)
  }
  return args
}
