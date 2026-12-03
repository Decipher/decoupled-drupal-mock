import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, onTestFinished } from 'vitest'

const root = join(__dirname, '..', '..', '..')
// Every directory under presets/ that holds a package is a preset package.
const presets = readdirSync(join(root, 'presets')).filter((name) => existsSync(join(root, 'presets', name, 'package.json')))

const freePort = (): Promise<number> => new Promise((resolve) => {
  const probe = createServer().listen(0, '127.0.0.1', () => {
    const { port } = probe.address() as { port: number }
    probe.close(() => resolve(port))
  })
})

describe.each(presets)('the %s preset package', (preset) => {
  const dir = join(root, 'presets', preset)
  /** The default language's index under its own prefix, as the listing names it: `/en/jsonapi` for Umami, `/jsonapi` for Dashi. */
  const indexed = (port: number | string): RegExp => {
    const { languages, defaultLanguage } = JSON.parse(readFileSync(join(dir, 'dump', 'manifest.json'), 'utf8')) as { languages: Record<string, string>, defaultLanguage: string }
    const prefix = languages[defaultLanguage]
    return new RegExp(`^  JSON:API \\(${defaultLanguage}\\) +http://127\\.0\\.0\\.1:${port}${prefix ? `/${prefix}` : ''}/jsonapi$`, 'm')
  }
  const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { name: string, bin?: string | Record<string, string>, files: string[] }

  // npm names a command given as a string after the package, and removes one whose path starts with ./ when it publishes.
  it('has a command named after the package, which it publishes', () => {
    expect(manifest.bin).toBe('bin.js')
    expect(manifest.files).toContain('bin.js')
  })

  it('prints its usage for --help, named after its package, and exits without serving', () => {
    for (const flag of ['--help', '-h']) {
      const { status, stdout, stderr } = spawnSync(process.execPath, [join(dir, 'bin.js'), flag], { cwd: root, encoding: 'utf8', timeout: 20000 })
      expect(stderr).toBe('')
      expect(status).toBe(0)
      expect(stdout).toMatch(new RegExp(`^Usage: ${manifest.name} \\[serve\\] \\[--port 3005\\] `))
      for (const command of ['start', 'status', 'stop']) expect(stdout).toContain(`\n       ${manifest.name} ${command} [--port 3005]`)
    }
  })

  it('stops at an option it does not take, and names it', () => {
    const { status, stdout, stderr } = spawnSync(process.execPath, [join(dir, 'bin.js'), '--prot', '3006'], { cwd: root, encoding: 'utf8', timeout: 20000 })
    expect(status).toBe(1)
    expect(stdout).toBe('')
    expect(stderr.trim()).toBe(`Unknown option --prot. Run ${manifest.name} --help for usage.`)
  })

  it('serves its own build with the options serve takes, so npx runs it in one command', async () => {
    const port = await freePort()
    const child = spawn(process.execPath, [join(dir, 'bin.js'), '--port', String(port), '--no-cors'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] })
    // A command that hangs before it prints keeps the worker alive past the timeout unless this stops it.
    onTestFinished(() => {
      child.kill()
    })
    const said = await new Promise<string>((resolve, reject) => {
      let output = ''
      child.stdout.on('data', (chunk: Buffer) => {
        output += chunk.toString('utf8')
        // serve prints its line and the URLs under it at once.
        if (output.includes('listening on')) resolve(output.trim())
      })
      child.stderr.on('data', (chunk: Buffer) => reject(new Error(chunk.toString('utf8'))))
      child.on('exit', (code) => reject(new Error(`exited with ${code}`)))
    })
    const [line = '', ...listed] = said.split('\n')
    expect(line).toMatch(new RegExp(`listening on http://127\\.0\\.0\\.1:${port}$`))
    // Under it, the URLs a developer opens first.
    expect(listed.join('\n')).toMatch(indexed(port))
    // The build it serves is this package's, not another preset's.
    const build = JSON.parse(readFileSync(join(dir, 'dump', 'manifest.json'), 'utf8')) as { preset: string }
    expect(line.startsWith(`${build.preset} from Drupal `)).toBe(true)
    const response = await fetch(`http://127.0.0.1:${port}/jsonapi`, { headers: { Origin: 'https://frontend.test' } })
    expect(response.status).toBe(200)
    // --no-cors reached the server, so the options are the engine's own.
    expect(response.headers.get('access-control-allow-origin')).toBeNull()
  }, 30000)

  it('starts in the background, says whether it runs, and stops, so a script needs no polling loop', async () => {
    const port = String(await freePort())
    const pidFile = join(mkdtempSync(join(tmpdir(), 'ddm-preset-')), 'mock.pid')
    const run = (...args: string[]) => {
      const { status, stdout, stderr } = spawnSync(process.execPath, [join(dir, 'bin.js'), ...args, '--port', port, '--pid-file', pidFile], { cwd: root, encoding: 'utf8' })
      return { status, output: `${stdout}${stderr}`.trim() }
    }
    onTestFinished(() => {
      run('stop')
    })
    const build = JSON.parse(readFileSync(join(dir, 'dump', 'manifest.json'), 'utf8')) as { preset: string }
    expect(run('status')).toEqual({ status: 1, output: `No mock is running on port ${port}.` })
    const started = run('start', '--cors-credentials', '--cors-origin', 'https://frontend.test')
    expect(started.status).toBe(0)
    // What serve prints, so the logs read the same: the line that says where, then the URLs under it.
    expect(started.output.split('\n')[0]).toMatch(new RegExp(`^${build.preset} from Drupal .+, listening on http://127\\.0\\.0\\.1:${port}$`))
    expect(started.output).toMatch(indexed(port))
    const response = await fetch(`http://127.0.0.1:${port}/jsonapi`, { headers: { Origin: 'https://frontend.test' } })
    expect(response.status).toBe(200)
    // The serve options reached the server in the background too.
    expect(response.headers.get('access-control-allow-origin')).toBe('https://frontend.test')
    expect(response.headers.get('access-control-allow-credentials')).toBe('true')
    expect(run('status')).toMatchObject({ status: 0, output: expect.stringMatching(new RegExp(`^${build.preset} is running on http://127\\.0\\.0\\.1:${port}, pid \\d+\\.$`)) })
    expect(run('stop')).toMatchObject({ status: 0, output: expect.stringMatching(/^Stopped the mock on port \d+, pid \d+\.$/) })
    expect(run('stop')).toEqual({ status: 0, output: `No mock is running on port ${port}.` })
    expect(run('start', '--ready-timeout', 'soon')).toEqual({ status: 1, output: '--ready-timeout is a number of seconds, not soon.' })
    expect(spawnSync(process.execPath, [join(dir, 'bin.js'), 'start', '--pid-file', '--port', port], { cwd: root, encoding: 'utf8' }).stderr.trim()).toBe('--pid-file names a file: --pid-file ./mock.pid')
  }, 30000)
})
