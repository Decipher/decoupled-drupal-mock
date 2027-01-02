/**
 * Runs the commands of the CI recipes in `examples/ci/` against a preset, so that a change to the snapshot tool which
 * breaks a recipe fails here.
 *
 * The lines come from the recipes as they are, and the ones that run the tool are run: record, check, diff and pack. The
 * mock is the site, on a port of this machine that this script opens and closes. The lines that download the scanner or
 * talk to a registry are not run. `npm` and `curl` fail here, so nothing is published even when such a line slips in.
 *
 * Usage: node scripts/run-ci-recipes.mjs [--port 9260]
 * Both packages have to be built first.
 */

import { spawn, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse } from 'yaml'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const at = (...parts) => path.join(ROOT, ...parts)
const read = (file) => readFileSync(at(file), 'utf8')

const TOOL = 'decoupled-drupal-mock-snapshot'
const VERSION = JSON.parse(read('packages/snapshot/package.json')).version
const COMMANDS = ['record', 'check', 'diff', 'pack']

/** What the CI host sets for a job. A recipe refers to these by name. */
const HOST = {
  CI_API_V4_URL: 'https://gitlab.example.com/api/v4',
  CI_PROJECT_ID: '7',
  CI_PIPELINE_IID: '17',
  GITHUB_RUN_NUMBER: '17',
}

const runsTool = (line) => /\bnpx\b/.test(line)

/** A value of GitLab's `variables`, with the names in it replaced. */
const expanded = (value, env) => String(value).replace(/\$\{(\w+)\}/g, (whole, name) => env[name] ?? whole)

/** The job of the GitLab recipe: its lines share one shell. */
const gitlab = () => {
  const { script, variables } = parse(read('examples/ci/gitlab-ci.yml')).snapshot
  const env = Object.fromEntries(Object.entries(variables).map(([name, value]) => [name, expanded(value, HOST)]))
  return { file: 'examples/ci/gitlab-ci.yml', env, scripts: [script.filter(runsTool).join('\n')], left: script.filter((line) => !runsTool(line)).length }
}

/** The job of the GitHub recipe: each step has a shell of its own. */
const github = () => {
  const { env, steps } = parse(read('examples/ci/github-actions.yml')).jobs.snapshot
  const lines = steps.filter(({ run }) => run).map(({ run }) => run)
  return { file: 'examples/ci/github-actions.yml', env, scripts: lines.filter(runsTool), left: lines.filter((line) => !runsTool(line)).length }
}

/** The step that the page about updates adds to the end of either recipe. */
const lastStep = () => {
  const found = [...read('docs/drupal-updates.md').matchAll(/^```sh\n([\s\S]*?)^```$/gm)].map(([, code]) => code).filter((code) => code.includes('$TOOL_VERSION'))
  if (found.length !== 1) throw new Error(`docs/drupal-updates.md has ${found.length} steps for a recipe, and this expects one.`)
  return found[0]
}

/** Commands that stand in for the real ones: `npx` runs the tool of this repository, and the others refuse. */
const writeCommands = (bin, log) => {
  const commands = {
    npx: `[ "$1" = --yes ] && [ "$2" = "${TOOL}@${VERSION}" ] || { echo "This runs ${TOOL}@${VERSION} with --yes, and the recipe has: $*" >&2; exit 1; }\nshift 2\necho "$1" >> "${log}"\nexec "${process.execPath}" "${at('packages/snapshot/dist/cli.js')}" "$@"`,
    npm: 'echo "npm is not run here." >&2\nexit 1',
    curl: 'echo "curl is not run here." >&2\nexit 1',
  }
  mkdirSync(bin)
  for (const [name, body] of Object.entries(commands)) {
    writeFileSync(path.join(bin, name), `#!/usr/bin/env bash\n${body}\n`)
    chmodSync(path.join(bin, name), 0o755)
  }
}

/** The config of the recipes, for the client and the language that the preset has. */
const configFor = () => {
  const config = JSON.parse(read('examples/ci/snapshot.config.json'))
  const { scope: _scope, ...access } = config.access
  return { ...config, languages: { en: 'en' }, defaultLanguage: 'en', access: { ...access, clientId: 'decoupled-drupal-mock' } }
}

const runRecipe = ({ file, env, scripts, left }, site) => {
  const folder = mkdtempSync(path.join(tmpdir(), 'ci-recipe-'))
  const [bin, job, log] = ['bin', 'job', 'log'].map((name) => path.join(folder, name))
  try {
    writeCommands(bin, log)
    mkdirSync(job)
    writeFileSync(path.join(job, 'snapshot.config.json'), JSON.stringify(configFor()))
    const environment = { ...process.env, ...HOST, ...env, PATH: `${bin}${path.delimiter}${process.env.PATH}`, SNAPSHOT_SITE_URL: site, SNAPSHOT_CLIENT_SECRET: 'decoupled-drupal-mock', GITHUB_STEP_SUMMARY: path.join(job, 'summary.md') }
    const run = (script) => {
      const { status, stdout, stderr } = spawnSync('bash', ['-eo', 'pipefail', '-c', script], { cwd: job, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env: environment })
      if (status !== 0) throw new Error(`${file} failed at:\n${script}\n${stdout}\n${stderr}`)
    }

    // The first run has nothing to compare with, and what it packs is the published snapshot of the second one.
    for (const script of scripts) run(script)
    renameSync(path.join(job, 'snapshot.package'), path.join(job, 'previous'))
    rmSync(path.join(job, 'snapshot'), { recursive: true })
    for (const script of [...scripts, lastStep()]) run(script)

    const ran = readFileSync(log, 'utf8').split('\n')
    const missing = COMMANDS.filter((command) => !ran.includes(command))
    if (missing.length) throw new Error(`${file} did not run ${missing.join(', ')}.`)
    const packed = JSON.parse(readFileSync(path.join(job, 'snapshot.package/package.json'), 'utf8'))
    if (packed.name !== env.SNAPSHOT_PACKAGE || packed.private || !packed.publishConfig?.registry) throw new Error(`${file} packed something that \`npm publish\` would not send to its registry.`)
    const diff = readFileSync(path.join(job, 'snapshot-diff.md'), 'utf8')
    if (!/^## Shape\n\nNo change\.$/m.test(diff)) throw new Error(`${file} compared two recordings of one site, and the shape differs:\n${diff}`)
    console.log(`${file}: ran ${COMMANDS.join(', ')} twice, and packed ${packed.name} ${packed.version}. Not run: ${left} lines or steps, for the scanner and the registry.`)
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

const isUp = (url) => fetch(url).then(({ ok }) => ok, () => false)

/** Starts the mock, and gives a function that stops it. */
const startSite = async (site, port) => {
  if (await isUp(`${site}/jsonapi`)) throw new Error(`Something answers on port ${port} already. Give another one with --port.`)
  const mock = spawn(process.execPath, [at('packages/engine/dist/cli.js'), 'serve', at('presets/umami/dump'), '--port', String(port), '--quiet'], { stdio: ['ignore', 'ignore', 'inherit'] })
  const stop = () => mock.kill()
  for (const until = Date.now() + 60000; !await isUp(`${site}/jsonapi`);) {
    if (mock.exitCode !== null || Date.now() > until) {
      stop()
      throw new Error('The mock did not start.')
    }
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  return stop
}

const flag = process.argv.indexOf('--port')
const port = flag < 0 ? 9260 : Number(process.argv[flag + 1])
if (!Number.isInteger(port)) throw new Error('--port takes a number.')
for (const built of ['packages/engine/dist/cli.js', 'packages/snapshot/dist/cli.js']) if (!existsSync(at(built))) throw new Error(`There is no ${built}. Build both packages first.`)

const site = `http://127.0.0.1:${port}`
const stop = await startSite(site, port)
try {
  for (const recipe of [gitlab(), github()]) runRecipe(recipe, site)
} finally {
  stop()
}
