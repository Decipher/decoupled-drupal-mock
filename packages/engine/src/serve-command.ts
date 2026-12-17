import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { basename, dirname, join, resolve } from 'node:path'
import { daemonOptions, daemonSpec, parseArgs, readOptions, serveOptions, serveSpec } from './args.js'
import { bannerLines } from './banner.js'
import { daemonCommand } from './daemon.js'
import { withFixtures } from './extend.js'
import type { Extension } from './extend.js'
import { createMock } from './mock.js'
import { loadDump, loadOverlay } from './load.js'
import { presetDir } from './preset.js'
import { listen } from './serve.js'

export { serveOptions }

/**
 * Serves a preset over HTTP until the process ends, and says where. `decoupled-drupal-mock serve` calls it, and so does
 * each preset package's own command, with its own build directory, so the two take the same options.
 * `--host 0.0.0.0` reaches it from outside a container. `--base-url` is the address the answers' links name, for a
 * server reached through another one, such as a forwarded port. `--control` opens the routes a test uses to reset the
 * writes and to sign in, for a test's server only. `--cors-credentials` answers CORS as a Drupal with
 * `supportsCredentials` does, so a browser on another origin can send the session cookie. It names only a loopback
 * origin, unless `--cors-origin` lists the origins to name, once for each. `--extension` loads a module whose default
 * export is an extension, and can be given more than once. `--overlay` adds a recorded overlay, such as your site's
 * patch or module, by its file, and can too. `--jsonapi-debug` answers as a site with `jsonapi.debug` on, naming what
 * JSON:API leaves out of a document. Once it listens it prints where, and the URLs and accounts it serves
 * unless `--quiet` is given. `--help` prints the options and ends the process with status 0. A mistake, an option it
 * does not take among them, is printed and ends the process with status 1.
 *
 * @param target - The preset: a directory, a preset package or its short name.
 * @param rest - The options.
 * @returns A function that closes the server, for a caller that runs it in its own process.
 */
export const serveCommand = async (target: string, rest: string[]): Promise<() => Promise<void>> => {
  const args = readOptions(rest, serveSpec, `Options: ${serveOptions}`)
  const option = args.value
  const port = Number(option('port', '3005'))
  const host = option('host', '127.0.0.1')
  // The links are written before the server binds, so a port the system would pick cannot be named in them.
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error(`--port must be a port from 1 to 65535, not ${option('port', '3005')}.`)
    process.exit(1)
  }
  // An address to bind is not always one to reach: no client can follow a link to 0.0.0.0.
  const reachable = host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host
  const baseUrl = option('base-url', `http://${reachable.includes(':') ? `[${reachable}]` : reachable}:${port}`)
  let dir: string
  try {
    dir = presetDir(target)
  } catch (error) {
    console.error((error as Error).message)
    process.exit(1)
  }
  const dump = loadDump(dir)
  const extensions: Extension[] = []
  // Overlays first, as loadPreset and startMock take them: an extension's own answers win.
  for (const overlay of args.values('overlay')) {
    try {
      extensions.push(loadOverlay(dir, overlay))
    } catch (error) {
      console.error((error as Error).message)
      process.exit(1)
    }
  }
  for (const file of args.values('extension')) {
    try {
      const loaded = (await import(pathToFileURL(resolve(file)).href) as { default?: Extension }).default
      if (!loaded || typeof loaded !== 'object') throw new Error('it has no default export of an extension')
      extensions.push(loaded)
    } catch (error) {
      console.error(`The extension ${file} did not load: ${(error as Error).message}`)
      process.exit(1)
    }
  }
  const origins: string[] = []
  for (const given of args.values('cors-origin')) {
    let origin: string | undefined
    try {
      origin = new URL(given).origin
    } catch {
      // Not a URL, so not an origin.
    }
    if (!origin || origin === 'null') {
      console.error(serveSpec.values['cors-origin'])
      process.exit(1)
    }
    origins.push(origin)
  }
  if (origins.length && (!args.flag('cors-credentials') || args.flag('no-cors'))) {
    console.error('--cors-origin lists the origins CORS with credentials names, so it needs --cors-credentials and CORS on.')
    process.exit(1)
  }
  const drupal = createMock(dump, { baseUrl, extensions, jsonapi: { debug: args.flag('jsonapi-debug') } })
  const { url, close } = await listen(drupal, port, host, { files: dir, cors: !args.flag('no-cors'), credentials: args.flag('cors-credentials'), origins, control: args.flag('control') }).catch((error: NodeJS.ErrnoException) => {
    console.error(error.code === 'EADDRINUSE' ? `Port ${port} is in use: name another with --port.` : error.message)
    process.exit(1)
  })
  // `start` waits for the first line, so it stays as it was. The rest go out with it.
  const said = `${dump.manifest.preset} from Drupal ${dump.manifest.drupal.core}, listening on ${url}`
  const color = !!process.stdout.isTTY && !process.env.NO_COLOR
  console.log(args.flag('quiet') ? said : [said, '', ...bannerLines(withFixtures(dump, extensions), baseUrl, color), ''].join('\n'))
  return close
}

/** The commands, `serve` first, which a preset package's command runs when it is given none. */
const commands = ['serve', 'start', 'status', 'stop'] as const

/**
 * What `--help` prints: the engine's command, which names a preset, or a preset package's own, which serves itself.
 *
 * @param name - The command, as a shell runs it.
 * @param preset - Whether it is a preset package's own command.
 */
export const usage = (name: string, preset: boolean): string => [
  `Usage: ${name} ${preset ? '[serve]' : 'serve <preset>'} ${serveOptions}`,
  `       ${name} start${preset ? '' : ' <preset>'} ${serveOptions} ${daemonOptions}`,
  `       ${name} status [--port 3005] [--pid-file <file>]`,
  `       ${name} stop [--port 3005] [--pid-file <file>]`,
  '',
  preset
    ? 'serve, the default, runs the preset on port 3005 until it is stopped. start runs it in the background, and'
    : 'serve runs a preset on port 3005 until it is stopped. start runs it in the background, and',
  'status and stop find it again by its port. --help or -h prints this.',
].join('\n')

/**
 * Reads a command line and runs its command. The engine's `cli.js` and each preset package's `bin.js` both come here,
 * so they read their options the same way.
 *
 * @param argv - The command and its options.
 * @param name - The command, as a shell runs it, for the usage.
 * @param entry - The script to run again in the background for `start`.
 * @param dir - A preset package's build directory, which it serves without naming a preset.
 * @returns For `serve`, a function that closes the server, as `serveCommand` returns it.
 */
export const runCommand = async (argv: string[], name: string, entry: string, dir?: string): Promise<(() => Promise<void>) | undefined> => {
  const preset = dir !== undefined
  const [first] = argv
  const named = commands.find((command) => command === first)
  // A preset package serves when it is given no command, and the engine has no command to run by default.
  const command = named ?? (preset && (first === undefined || first.startsWith('-')) ? 'serve' : undefined)
  const args = parseArgs(named ? argv.slice(1) : argv, command === 'serve' ? serveSpec : daemonSpec, `Run ${name} --help for usage.`)
  if (args.help) {
    console.log(usage(name, preset))
    return process.exit(0)
  }
  // An unknown option comes first, since the value given after it reads as an argument.
  if (command !== undefined && args.error) {
    console.error(args.error)
    return process.exit(1)
  }
  // serve and start name the preset to the engine. A preset package's command and status and stop take none.
  const wanted = preset || command === 'status' || command === 'stop' ? 0 : 1
  if (command === undefined || args.positionals.length !== wanted) {
    console.error(usage(name, preset))
    return process.exit(1)
  }
  const target = dir ?? args.positionals[0]!
  if (command === 'serve') return serveCommand(target, args.options)
  // start runs the foreground command again, which for the engine names the preset.
  if (command === 'start') await daemonCommand('start', preset ? [entry] : [entry, 'serve', target], args.options)
  else await daemonCommand(command, [], args.options)
  return undefined
}

/** A preset package's name, from the package.json beside its command, or its directory's when it has none. */
const packageName = (entry: string): string => {
  try {
    const { name } = JSON.parse(readFileSync(join(dirname(entry), 'package.json'), 'utf8')) as { name?: string }
    if (name) return name
  } catch {
    // No package.json to name it.
  }
  return basename(dirname(entry))
}

/**
 * A preset package's own command: `serve`, or no command at all, serves the preset in the foreground, and `start`,
 * `status` and `stop` run it in the background as `daemonCommand` says. `--help` prints its usage, named after the
 * package. Each preset's `bin.js` calls it with its own build directory and its own path, which `start` runs again in
 * the background.
 *
 * @param dir - The preset's build directory.
 * @param argv - The command and its options.
 * @param entry - The path of the preset's command.
 * @returns For `serve`, a function that closes the server.
 */
export const presetCommand = (dir: string, argv: string[], entry: string): Promise<(() => Promise<void>) | undefined> => runCommand(argv, packageName(entry), entry, dir)
