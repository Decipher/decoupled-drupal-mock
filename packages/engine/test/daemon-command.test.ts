import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { daemonCommand, identityOf, running, stop } from '../src/daemon'
import { presetCommand, serveCommand } from '../src/serve-command'

const root = join(__dirname, '..', '..', '..')
const cli = join(root, 'packages', 'engine', 'dist', 'cli.js')
const umami = join(root, 'presets', 'umami', 'dump')

/** What process.exit was called with, thrown so the command stops where the real one would. */
class Exit extends Error {
  constructor(readonly code: number | undefined) {
    super(`exit ${code}`)
  }
}

const freePort = (): Promise<number> => new Promise((resolve) => {
  const probe = createServer().listen(0, '127.0.0.1', () => {
    const { port } = probe.address() as { port: number }
    probe.close(() => resolve(port))
  })
})

let printed: string[]
/** What went to standard output alone, which is where usage asked for goes. */
let logged: string[]
beforeEach(() => {
  printed = []
  logged = []
  vi.spyOn(process, 'exit').mockImplementation((code?: string | number | null) => {
    throw new Exit(code === null || code === undefined ? undefined : Number(code))
  })
  vi.spyOn(console, 'log').mockImplementation((line: string) => {
    printed.push(line)
    logged.push(line)
  })
  vi.spyOn(console, 'error').mockImplementation((line: string) => void printed.push(line))
})
afterEach(() => {
  vi.restoreAllMocks()
})

/** Runs a command and returns what it printed and the status it would have exited with. */
const run = async (command: () => Promise<unknown>): Promise<{ status: number, output: string }> => {
  try {
    await command()
    return { status: 0, output: printed.join('\n') }
  } catch (error) {
    if (error instanceof Exit) return { status: error.code ?? 0, output: printed.join('\n') }
    throw error
  }
}

const setUp = async () => {
  const port = String(await freePort())
  const pidFile = join(mkdtempSync(join(tmpdir(), 'ddm-command-')), 'mock.pid')
  onTestFinished(async () => {
    await stop(pidFile)
  })
  return { port, pidFile, options: ['--port', port, '--pid-file', pidFile] }
}

describe('the start, status and stop commands', () => {
  it('start, status and stop a server, and say so', async () => {
    const { port, options } = await setUp()
    expect(await run(() => daemonCommand('status', [], options))).toEqual({ status: 1, output: `No mock is running on port ${port}.` })
    printed = []
    const started = await run(() => daemonCommand('start', [cli, 'serve', umami], [...options, '--ready-timeout', '20']))
    expect(started.status).toBe(0)
    // The line serve prints, then the URLs under it.
    expect(started.output.split('\n')[0]).toMatch(new RegExp(`^umami from Drupal .+, listening on http://127\\.0\\.0\\.1:${port}$`))
    expect(started.output).toContain(`http://127.0.0.1:${port}/en/jsonapi`)
    printed = []
    expect(await run(() => daemonCommand('status', [], options))).toMatchObject({ status: 0, output: expect.stringMatching(new RegExp(`^umami is running on http://127\\.0\\.0\\.1:${port}, pid \\d+\\.$`)) })
    printed = []
    expect(await run(() => daemonCommand('start', [cli, 'serve', umami], options))).toMatchObject({ status: 1, output: expect.stringContaining(`already running on port ${port}`) })
    printed = []
    expect(await run(() => daemonCommand('stop', [], options))).toMatchObject({ status: 0, output: expect.stringMatching(new RegExp(`^Stopped the mock on port ${port}, pid \\d+\\.$`)) })
    printed = []
    expect(await run(() => daemonCommand('stop', [], options))).toEqual({ status: 0, output: `No mock is running on port ${port}.` })
    // --quiet reaches the server, which then prints its one line, and start prints that alone.
    printed = []
    const quiet = await run(() => daemonCommand('start', [cli, 'serve', umami], [...options, '--quiet', '--ready-timeout', '20']))
    expect(quiet).toMatchObject({ status: 0, output: expect.stringMatching(new RegExp(`^umami from Drupal .+, listening on http://127\\.0\\.0\\.1:${port}$`)) })
  }, 30000)

  it('say a server that has not listened yet is starting', async () => {
    const { port, pidFile, options } = await setUp()
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
    onTestFinished(() => {
      child.kill('SIGKILL')
    })
    writeFileSync(pidFile, JSON.stringify({ pid: child.pid, port: Number(port), host: '127.0.0.1', log: '', identity: identityOf(child.pid!) }))
    expect(await run(() => daemonCommand('status', [], options))).toEqual({ status: 0, output: `A mock is starting on port ${port}, pid ${child.pid}.` })
  })

  it('refuse options they cannot use, before anything runs', async () => {
    const { pidFile } = await setUp()
    const refusals: Array<[string[], string]> = [
      [['--port', 'none'], '--port must be a port from 1 to 65535, not none.'],
      [['--port', '70000'], '--port must be a port from 1 to 65535, not 70000.'],
      [['--ready-timeout', '0'], '--ready-timeout is a number of seconds, not 0.'],
      [['--ready-timeout', 'soon'], '--ready-timeout is a number of seconds, not soon.'],
      [['--pid-file'], '--pid-file names a file: --pid-file ./mock.pid'],
      [['--pid-file', '--port', '3005'], '--pid-file names a file: --pid-file ./mock.pid'],
    ]
    for (const [options, message] of refusals) {
      printed = []
      expect(await run(() => daemonCommand('start', [cli, 'serve', umami], options))).toEqual({ status: 1, output: message })
    }
    expect(existsSync(pidFile)).toBe(false)
  })

  it('report a start that fails, with its log', async () => {
    const { options } = await setUp()
    expect(await run(() => daemonCommand('start', ['-e', 'console.error("broken"); process.exit(2)', '--'], options))).toEqual({ status: 1, output: 'The mock exited with status 2 before it listened.\nbroken' })
  })

  it('leave a process alone whose pid the system gave to something else', async () => {
    const { port, pidFile } = await setUp()
    // Something else holds the port under the recorded pid, and started at another time than the server did.
    const child = spawn(process.execPath, ['-e', `require('node:net').createServer().listen(${port}, '127.0.0.1', () => console.log('up'))`], { stdio: ['ignore', 'pipe', 'ignore'] })
    onTestFinished(() => {
      child.kill('SIGKILL')
    })
    await new Promise((done) => child.stdout.once('data', done))
    const record = { pid: child.pid, port: Number(port), host: '127.0.0.1', log: '', url: `http://127.0.0.1:${port}`, identity: 'Thu Jan  1 00:00:00 1970 node packages/engine/dist/cli.js serve umami' }
    writeFileSync(pidFile, JSON.stringify(record))
    expect(await running(pidFile)).toBeUndefined()
    expect(await stop(pidFile)).toBeUndefined()
    expect(child.exitCode).toBeNull()
    expect(child.signalCode).toBeNull()
    // A record with nothing to tell the process by is forgotten, and nothing is signalled.
    const { identity: _, ...unrecorded } = record
    writeFileSync(pidFile, JSON.stringify(unrecorded))
    expect(await stop(pidFile)).toBeUndefined()
    expect(child.signalCode).toBeNull()
    // Where ps cannot say what the process is, the commands say so and leave the record for a person to check.
    writeFileSync(pidFile, JSON.stringify({ ...record, identity: identityOf(child.pid!) }))
    const saved = process.env.PATH
    process.env.PATH = mkdtempSync(join(tmpdir(), 'ddm-no-ps-'))
    try {
      for (const command of ['status', 'stop'] as const) {
        printed = []
        expect(await run(() => daemonCommand(command, [], ['--port', port, '--pid-file', pidFile]))).toEqual({ status: 1, output: `ps cannot say whether pid ${child.pid} is still the mock, so it is left alone. Check it, then remove ${pidFile}.` })
      }
    } finally {
      process.env.PATH = saved
    }
    expect(existsSync(pidFile)).toBe(true)
    expect(child.signalCode).toBeNull()
  })
})

describe('a preset package\'s command', () => {
  it('passes start, status and stop to the background server', async () => {
    const { port, options } = await setUp()
    expect(await run(() => presetCommand(umami, ['status', ...options], join(root, 'presets', 'umami', 'bin.js')))).toEqual({ status: 1, output: `No mock is running on port ${port}.` })
  })

  it('serves in the foreground with no command or with serve, and checks the options serve takes', async () => {
    for (const argv of [['--port', 'none'], ['serve', '--port', 'none']]) {
      printed = []
      expect(await run(() => presetCommand(umami, argv, join(root, 'presets', 'umami', 'bin.js')))).toEqual({ status: 1, output: '--port must be a port from 1 to 65535, not none.' })
    }
  })

  it('prints where it listens and the URLs under it, the line alone with --quiet, and dims a terminal\'s labels', async () => {
    const served = async (...flags: string[]): Promise<string> => {
      printed = []
      const close = await serveCommand(umami, ['--port', String(await freePort()), ...flags])
      await close()
      return printed.join('\n')
    }
    // Whatever runs the suite, each check says whether it is a terminal.
    const tty = Object.getOwnPropertyDescriptor(process.stdout, 'isTTY')
    const terminal = (on: boolean) => Object.defineProperty(process.stdout, 'isTTY', { value: on, configurable: true })
    try {
      vi.stubEnv('NO_COLOR', '')
      terminal(false)
      const listed = await served('--base-url', 'https://mock.example.com')
      expect(listed.split('\n')[0]).toMatch(/^umami from Drupal .+, listening on http:\/\/127\.0\.0\.1:\d+$/)
      // The links name the base URL the answers name.
      expect(listed).toContain('  JSON:API (es)     https://mock.example.com/es/jsonapi')
      expect(listed).toContain('  Accounts          editor, author, reader')
      expect((await served('--quiet')).split('\n')).toHaveLength(1)
      // The listing is of what the server answers, so an overlay that drops the main menu drops its row.
      const dropped = join(mkdtempSync(join(tmpdir(), 'ddm-banner-')), 'no-menu.mjs')
      writeFileSync(dropped, `export default { name: 'no-menu', overlay: { removed: ['GET /en/jsonapi/menu_items/main', 'GET /es/jsonapi/menu_items/main'] } }`)
      expect(listed).toContain('Main menu')
      expect(await served('--extension', dropped)).not.toContain('Main menu')
      terminal(true)
      expect(await served()).toContain('\x1b[2mJSON:API (en)')
      vi.stubEnv('NO_COLOR', '1')
      expect(await served()).not.toContain('\x1b[')
    } finally {
      vi.unstubAllEnvs()
      if (tty) Object.defineProperty(process.stdout, 'isTTY', tty)
      else delete (process.stdout as { isTTY?: boolean }).isTTY
    }
  }, 30000)

  it('checks each --cors-origin, and that CORS with credentials is on to name it', async () => {
    const serve = (...argv: string[]) => run(() => presetCommand(umami, argv, join(root, 'presets', 'umami', 'bin.js')))
    for (const origin of ['null', 'frontend.test', '--control']) {
      printed = []
      expect(await serve('--cors-credentials', '--cors-origin', origin)).toEqual({ status: 1, output: '--cors-origin names an origin: --cors-origin http://localhost:3000' })
    }
    for (const flags of [[], ['--cors-credentials', '--no-cors']]) {
      printed = []
      expect(await serve(...flags, '--cors-origin', 'http://localhost:3000')).toEqual({ status: 1, output: '--cors-origin lists the origins CORS with credentials names, so it needs --cors-credentials and CORS on.' })
    }
    // Valid origins reach the server. A port in use stops it there, so the test leaves no server running.
    const taken = createServer().listen(0, '127.0.0.1')
    await new Promise((done) => taken.once('listening', done))
    onTestFinished(() => new Promise<void>((done) => taken.close(() => done())))
    const { port } = taken.address() as { port: number }
    printed = []
    expect(await serve('--port', String(port), '--cors-credentials', '--cors-origin', 'http://localhost:3000/path', '--cors-origin', 'https://frontend.test')).toEqual({ status: 1, output: `Port ${port} is in use: name another with --port.` })
  })
})


describe('a preset package\'s options', () => {
  const bin = join(root, 'presets', 'umami', 'bin.js')
  const command = (...argv: string[]) => run(() => presetCommand(umami, argv, bin))

  it('prints its usage for --help or -h, wherever it comes, and serves nothing', async () => {
    const port = String(await freePort())
    const commandLines = [['--help'], ['-h'], ['serve', '--help'], ['--port', port, '-h'], ['start', '--port', port, '--help'], ['status', '-h'], ['stop', '--help'], ['--prot', '1', '--help'], ['--port', '-h'], ['--host', '-h'], ['start', '--pid-file', '-h']]
    for (const argv of commandLines) {
      printed = []
      logged = []
      const said = await command(...argv)
      expect(said.status, argv.join(' ')).toBe(0)
      // On standard output, so it can be piped to a pager.
      expect(logged.join('\n')).toBe(said.output)
      const lines = said.output.split('\n')
      expect(lines[0]).toMatch(/^Usage: decoupled-drupal-mock-umami \[serve\] \[--port 3005\] \[--host 127\.0\.0\.1\] /)
      expect(lines[1]).toMatch(/^ {7}decoupled-drupal-mock-umami start \[--port 3005\] .+ \[--pid-file <file>\] \[--ready-timeout 30\]$/)
      expect(lines[2]).toBe('       decoupled-drupal-mock-umami status [--port 3005] [--pid-file <file>]')
      expect(lines[3]).toBe('       decoupled-drupal-mock-umami stop [--port 3005] [--pid-file <file>]')
      expect(said.output).toContain('serve, the default, runs the preset on port 3005')
    }
    // Nothing listens on the port it was given.
    const probe = createServer().listen(Number(port), '127.0.0.1')
    await new Promise((done) => probe.once('listening', done))
    await new Promise<void>((done) => probe.close(() => done()))
  })

  it('refuses an option it does not take, and names it', async () => {
    const refusals: Array<[string[], string]> = [
      [['--prot', '3006'], '--prot'],
      [['serve', '--quite'], '--quite'],
      [['--port=3006'], '--port=3006'],
      [['-p', '3006'], '-p'],
      // The background options belong to start, status and stop.
      [['--pid-file', './mock.pid'], '--pid-file'],
      [['start', '--pid', './mock.pid'], '--pid'],
      [['status', '--prot', '3006'], '--prot'],
      [['stop', '--prot', '3006'], '--prot'],
    ]
    for (const [argv, option] of refusals) {
      printed = []
      expect(await command(...argv)).toEqual({ status: 1, output: `Unknown option ${option}. Run decoupled-drupal-mock-umami --help for usage.` })
    }
  })

  it('prints its usage for a command or an argument it does not know', async () => {
    for (const argv of [['restart'], ['serve', 'umami'], ['status', 'now']]) {
      printed = []
      logged = []
      expect(await command(...argv)).toMatchObject({ status: 1, output: expect.stringMatching(/^Usage: decoupled-drupal-mock-umami \[serve\] /) })
      expect(logged).toEqual([])
    }
  })

  it('takes every option each command took before', async () => {
    const { port, pidFile } = await setUp()
    // A port in use stops serve once it has read its options, so the test leaves no server running.
    const taken = createServer().listen(0, '127.0.0.1')
    await new Promise((done) => taken.once('listening', done))
    onTestFinished(() => new Promise<void>((done) => taken.close(() => done())))
    const busy = String((taken.address() as { port: number }).port)
    const extension = join(mkdtempSync(join(tmpdir(), 'ddm-options-')), 'none.mjs')
    writeFileSync(extension, `export default { name: 'none' }`)
    const overlay = join(root, 'examples', 'overlays', 'jsonapi-extras.json.gz')
    const serve = ['--port', busy, '--host', '127.0.0.1', '--base-url', 'http://mock.test', '--quiet', '--control', '--extension', extension, '--overlay', overlay]
    const inUse = { status: 1, output: `Port ${busy} is in use: name another with --port.` }
    expect(await command(...serve, '--cors-credentials', '--cors-origin', 'http://localhost:3000')).toEqual(inUse)
    printed = []
    expect(await command('serve', ...serve, '--no-cors')).toEqual(inUse)
    printed = []
    // start reads its own options before anything runs.
    expect(await command('start', ...serve, '--no-cors', '--pid-file', pidFile, '--ready-timeout', 'soon')).toEqual({ status: 1, output: '--ready-timeout is a number of seconds, not soon.' })
    for (const which of ['status', 'stop']) {
      printed = []
      expect(await command(which, '--port', port, '--pid-file', pidFile, '--ready-timeout', '5')).toEqual({ status: which === 'status' ? 1 : 0, output: `No mock is running on port ${port}.` })
    }
  })

  it('refuses an option with no value, by what the value should be', async () => {
    expect(await command('--overlay')).toEqual({ status: 1, output: '--overlay names an overlay file: --overlay ./overlays/my-patch.json.gz' })
    printed = []
    expect(await command('--extension', '--quiet')).toEqual({ status: 1, output: '--extension names a file: --extension ./my-extension.mjs' })
    printed = []
    expect(await command('--port', '--quiet')).toEqual({ status: 1, output: '--port names a port: --port 3005' })
  })

  it('serves in the process that runs it, and gives back a way to close the server', async () => {
    const port = await freePort()
    const close = await presetCommand(umami, ['serve', '--port', String(port), '--quiet'], bin)
    expect(close).toBeTypeOf('function')
    expect((await fetch(`http://127.0.0.1:${port}/jsonapi`)).status).toBe(200)
    await (close as () => Promise<void>)()
  })

  it('stops at an extension with no default export, and names the file', async () => {
    const extension = join(mkdtempSync(join(tmpdir(), 'ddm-options-')), 'empty.mjs')
    writeFileSync(extension, 'export const name = \'empty\'')
    expect(await command('--extension', extension)).toEqual({ status: 1, output: `The extension ${extension} did not load: it has no default export of an extension` })
  })

  it('names its usage after the directory of its command when no package.json names it', async () => {
    for (const manifest of [undefined, '{}']) {
      const dir = join(mkdtempSync(join(tmpdir(), 'ddm-named-')), 'my-preset')
      mkdirSync(dir)
      if (manifest) writeFileSync(join(dir, 'package.json'), manifest)
      printed = []
      expect(await run(() => presetCommand(umami, ['--help'], join(dir, 'bin.js')))).toMatchObject({ status: 0, output: expect.stringMatching(/^Usage: my-preset \[serve\] /) })
    }
  })

  it('names what JSON:API omits with --jsonapi-debug, as a site with jsonapi.debug on does', async () => {
    const omitted = async (...flags: string[]): Promise<unknown> => {
      const port = await freePort()
      const close = await serveCommand(umami, ['--port', String(port), '--quiet', ...flags])
      try {
        // Umami's block list holds a place for a Views block no user may view.
        return ((await (await fetch(`http://127.0.0.1:${port}/en/jsonapi/block/block`)).json()) as { meta?: { omitted?: unknown } }).meta?.omitted
      } finally {
        await close()
      }
    }
    expect(await omitted()).toBeUndefined()
    expect(await omitted('--jsonapi-debug')).toBeDefined()
  })

  it('reads its options the same way when serveCommand and daemonCommand are called alone', async () => {
    expect(await run(async () => {
      await serveCommand(umami, ['--help'])
    })).toEqual({ status: 0, output: expect.stringMatching(/^Options: \[--port 3005\] /) })
    printed = []
    expect(await run(async () => {
      await serveCommand(umami, ['--prot', '1'])
    })).toEqual({ status: 1, output: 'Unknown option --prot.' })
    printed = []
    expect(await run(async () => {
      await serveCommand(umami, ['umami'])
    })).toEqual({ status: 1, output: 'Unknown argument umami.' })
    printed = []
    expect(await run(() => daemonCommand('status', [], ['-h']))).toEqual({ status: 0, output: expect.stringMatching(/^Options: \[--port 3005\] .+ \[--pid-file <file>\] \[--ready-timeout 30\]$/) })
    printed = []
    expect(await run(() => daemonCommand('stop', [], ['--prot', '1']))).toEqual({ status: 1, output: 'Unknown option --prot.' })
  })
})

describe('the engine\'s command', () => {
  const cliWith = async (...argv: string[]) => {
    const saved = process.argv
    process.argv = [process.execPath, cli, ...argv]
    try {
      vi.resetModules()
      return await run(async () => {
        await import('../src/cli')
      })
    } finally {
      process.argv = saved
    }
  }

  it('prints its usage for a command it does not know', async () => {
    expect(await cliWith('restart')).toMatchObject({ status: 1, output: expect.stringMatching(/^Usage: decoupled-drupal-mock serve <preset> .+\n {7}decoupled-drupal-mock start <preset> /) })
    printed = []
    // start needs a preset, where status and stop take none.
    expect(await cliWith('start', '--port', '3005')).toMatchObject({ status: 1, output: expect.stringMatching(/^Usage: /) })
  })

  it('passes each command on with its options', async () => {
    const { port, options } = await setUp()
    expect(await cliWith('status', ...options)).toEqual({ status: 1, output: `No mock is running on port ${port}.` })
    printed = []
    expect(await cliWith('stop', ...options)).toEqual({ status: 0, output: `No mock is running on port ${port}.` })
    printed = []
    expect(await cliWith('start', 'umami', ...options, '--ready-timeout', 'soon')).toEqual({ status: 1, output: '--ready-timeout is a number of seconds, not soon.' })
    printed = []
    expect(await cliWith('serve', 'umami', '--port', 'none')).toEqual({ status: 1, output: '--port must be a port from 1 to 65535, not none.' })
  })

  it('starts a preset in the background from the built command, which runs itself again to serve it', async () => {
    const { port, options } = await setUp()
    // The built command, since start runs its own script again in a new process.
    const started = spawnSync(process.execPath, [cli, 'start', 'umami', ...options, '--ready-timeout', '20'], { cwd: root, encoding: 'utf8', timeout: 30000 })
    expect(started.stderr).toBe('')
    expect(started.status).toBe(0)
    expect(started.stdout.split('\n')[0]).toMatch(new RegExp(`^umami from Drupal .+, listening on http://127\\.0\\.0\\.1:${port}$`))
    expect((await fetch(`http://127.0.0.1:${port}/jsonapi`)).status).toBe(200)
  }, 30000)

  it('prints its usage for --help or -h and exits 0, before it serves anything', async () => {
    const commandLines = [['--help'], ['-h'], ['serve', '--help'], ['serve', 'umami', '--help'], ['start', 'umami', '-h'], ['status', '--help'], ['stop', '-h']]
    for (const argv of commandLines) {
      printed = []
      logged = []
      const said = await cliWith(...argv)
      expect(said.status, argv.join(' ')).toBe(0)
      expect(logged.join('\n')).toBe(said.output)
      const lines = said.output.split('\n')
      expect(lines[0]).toMatch(/^Usage: decoupled-drupal-mock serve <preset> \[--port 3005\] /)
      expect(lines[1]).toMatch(/^ {7}decoupled-drupal-mock start <preset> \[--port 3005\] /)
      expect(lines[2]).toBe('       decoupled-drupal-mock status [--port 3005] [--pid-file <file>]')
      expect(lines[3]).toBe('       decoupled-drupal-mock stop [--port 3005] [--pid-file <file>]')
    }
  })

  it('refuses an option it does not take, and names it', async () => {
    const refusals: Array<[string[], string]> = [
      [['serve', 'umami', '--prot', '3006'], '--prot'],
      [['start', 'umami', '--pid', './mock.pid'], '--pid'],
      [['serve', 'umami', '--pid-file', './mock.pid'], '--pid-file'],
      [['status', '--prot', '3006'], '--prot'],
      [['stop', '-p', '3006'], '-p'],
    ]
    for (const [argv, option] of refusals) {
      printed = []
      logged = []
      expect(await cliWith(...argv)).toEqual({ status: 1, output: `Unknown option ${option}. Run decoupled-drupal-mock --help for usage.` })
      // On standard error, so a script that pipes the usage never reads it.
      expect(logged).toEqual([])
    }
    // An argument past the preset is not one it knows either.
    printed = []
    logged = []
    expect(await cliWith('serve', 'umami', 'extra')).toMatchObject({ status: 1, output: expect.stringMatching(/^Usage: /) })
    expect(logged).toEqual([])
  })
})
