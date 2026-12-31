/**
 * Measures a recording of a site that `site.sh` made, and the mock with that recording. It prints the figures as JSON.
 *
 * Usage: node scripts/scale/measure.mjs --site=<url> --site-dir=<folder> --out=<new folder> [options]
 *   --administrator     Reads as an administrator, with the client of `setup` and the secret in SNAPSHOT_CLIENT_SECRET.
 *   --production        Reads with the settings that a site which may be production gets.
 *   --french            Reads the site in French too. It is read in English alone by default.
 *   --limit=<number>    Reads the newest so many of each content type, media type and vocabulary, and of the aliases.
 *   --max-requests=<number>  Stops after so many requests, to learn the pace. No snapshot is left then.
 *   --config=<file>     Adds the keys of a JSON file to the config.
 *   --recorded          Measures the snapshot that is in the folder already.
 * The engine has to be built first. The site's caches are cleared before the site is recorded, so each run starts cold.
 */

import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import { clearInterval } from 'node:timers'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { getHeapStatistics } from 'node:v8'
import { gunzipSync } from 'node:zlib'
import { PRODUCTION_POLITENESS } from '../../packages/snapshot/src/production.ts'
import { failureOf } from './failure.mjs'
import { figuresOf } from './figures.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const CLI = path.join(ROOT, 'packages/snapshot/src/cli.ts')
const ENGINE = path.join(ROOT, 'packages/engine/dist/cli.js')
const PORT = 8949

const { values: given } = parseArgs({ options: {
  site: { type: 'string' }, 'site-dir': { type: 'string' }, out: { type: 'string' }, limit: { type: 'string' }, 'max-requests': { type: 'string' }, config: { type: 'string' },
  administrator: { type: 'boolean' }, production: { type: 'boolean' }, french: { type: 'boolean' }, recorded: { type: 'boolean' },
} })
if (!given.site || !given['site-dir'] || !given.out) throw new Error('Give --site, --site-dir and --out.')
const out = path.resolve(given.out)
const snapshot = path.join(out, 'snapshot')
mkdirSync(out, { recursive: true })

const megabytes = (bytes) => Math.round(bytes / 1e5) / 10
const seconds = (from) => Math.round((performance.now() - from) / 100) / 10

/** A figure of the kernel's on a process, in megabytes. There is none off Linux, or once the process has ended. */
const memoryOf = (pid, name) => {
  try {
    // A process that is ending is still listed, without its memory.
    const [, kilobytes] = new RegExp(`${name}:\\s+(\\d+)`).exec(readFileSync(`/proc/${pid}/status`, 'utf8')) ?? []
    return kilobytes && megabytes(Number(kilobytes) * 1024)
  } catch {
    return undefined
  }
}

/** Runs a command of the tool. Each line of its output goes to a log, with the second it came at. */
const run = (name, args) => new Promise((resolve) => {
  const started = performance.now()
  const child = spawn(process.execPath, ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', CLI, ...args], { cwd: out, env: { ...process.env, CI: '1' } })
  const lines = []
  let peak = 0
  // The peak only grows, so the last reading before the end misses very little.
  const watch = setInterval(() => { peak = Math.max(peak, memoryOf(child.pid, 'VmHWM') ?? 0) }, 100)
  for (const stream of [child.stdout, child.stderr]) {
    let rest = ''
    stream.on('data', (chunk) => {
      const parts = (rest + chunk).split('\n')
      rest = parts.pop()
      for (const line of parts) lines.push(`${String(seconds(started)).padStart(8)}  ${line}`)
      writeFileSync(path.join(out, `${name}.log`), `${lines.join('\n')}\n`)
    })
  }
  child.on('close', (code, signal) => {
    clearInterval(watch)
    resolve({ exit: signal ?? code, seconds: seconds(started), peakMemoryMB: peak, lines: lines.map((line) => line.slice(10)) })
  })
})

const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => entry.isDirectory() ? walk(path.join(dir, entry.name)) : [path.join(dir, entry.name)])

/** The files and the bytes of each part of the snapshot, as they are and once decompressed. */
const sizes = () => {
  const parts = {}
  for (const file of walk(snapshot)) {
    const part = parts[path.relative(snapshot, file).split(path.sep)[0]] ??= { files: 0, bytes: 0, decompressed: 0 }
    const { size } = statSync(file)
    part.files++
    part.bytes += size
    part.decompressed += file.endsWith('.gz') ? gunzipSync(readFileSync(file)).length : size
  }
  return Object.fromEntries(Object.entries(parts).map(([part, { files, bytes, decompressed }]) => [part, { files, MB: megabytes(bytes), decompressedMB: megabytes(decompressed) }]))
}

/** Asks the mock for a path, and gives the time until the answer is read whole. */
const timed = async (origin, asked) => {
  const started = performance.now()
  const answer = await fetch(origin + asked)
  const body = await answer.text()
  return { status: answer.status, ms: Math.round(performance.now() - started), body }
}

/** Serves the snapshot, and times the start and the answers. */
const engine = async () => {
  const started = performance.now()
  const child = spawn(process.execPath, [ENGINE, 'serve', snapshot, '--port', String(PORT), '--quiet'], { stdio: ['ignore', 'pipe', 'pipe'] })
  const said = []
  const ended = new Promise((resolve) => { child.on('close', (code, signal) => resolve({ exit: signal ?? code })) })
  child.stderr.on('data', (chunk) => said.push(String(chunk)))
  const failed = await Promise.race([ended, new Promise((resolve) => { child.stdout.once('data', () => resolve(undefined)) })])
  if (failed) return { ...failed, seconds: seconds(started), said: said.join('').slice(-2000) }
  const figures = { loadSeconds: seconds(started), memoryMB: memoryOf(child.pid, 'VmRSS'), peakMemoryMB: memoryOf(child.pid, 'VmHWM'), answers: {} }
  const origin = `http://127.0.0.1:${PORT}`
  const list = '/jsonapi/node/article?page%5Blimit%5D=10'
  const first = await timed(origin, list)
  const id = JSON.parse(first.body).data?.[0]?.id
  const asked = {
    'the same list again': list,
    'a resource': `/jsonapi/node/article/${id}`,
    'a list with a filter, a sort and an include': `${list}&filter%5Btitle%5D%5Boperator%5D=CONTAINS&filter%5Btitle%5D%5Bvalue%5D=harbour&sort=-created&include=field_picture.field_media_image,field_category`,
    'a router lookup': '/router/translate-path?path=/article/1',
  }
  figures.answers['the first list'] = { status: first.status, ms: first.ms }
  for (const [name, one] of Object.entries(asked)) {
    const { status, ms } = await timed(origin, one)
    figures.answers[name] = { status, ms }
  }
  figures.memoryAfterMB = memoryOf(child.pid, 'VmRSS')
  child.kill()
  await ended
  return figures
}

const LIMITED = ['node--*', 'media--*', 'taxonomy_term--*', 'file--file', 'path_alias--path_alias']
const config = {
  name: 'scale',
  site: given.site,
  out: 'snapshot',
  composerDir: path.resolve(given['site-dir']),
  languages: { en: '', ...(given.french ? { fr: 'fr' } : {}) },
  defaultLanguage: 'en',
  // A visitor may not read the id of a menu, so its links are only recorded when they are named.
  routes: ['/jsonapi/menu_items/main'],
  requests: path.join(ROOT, 'scripts/scale/requests.txt'),
  ...(given.administrator ? { access: { level: 'administrator', tokenUrl: `${given.site}/oauth/token`, clientId: 'snapshot', clientSecret: '${SNAPSHOT_CLIENT_SECRET}', scope: 'snapshot' } } : {}),
  ...(given.limit ? { limits: Object.fromEntries(LIMITED.map((type) => [type, { newest: Number(given.limit) }])) } : {}),
  politeness: { ...(given.production ? PRODUCTION_POLITENESS : { delayMs: 0 }), ...(given['max-requests'] ? { maxRequests: Number(given['max-requests']) } : {}) },
  ...(given.config ? JSON.parse(readFileSync(given.config, 'utf8')) : {}),
}

const results = { started: new Date().toISOString(), node: process.version, heapLimitMB: megabytes(getHeapStatistics().heap_size_limit), delayMs: config.politeness.delayMs, level: config.access?.level ?? 'visitor', languages: Object.keys(config.languages) }
const save = () => writeFileSync(path.join(out, 'results.json'), `${JSON.stringify(results, null, 2)}\n`)
if (!given.recorded) {
  writeFileSync(path.join(out, 'snapshot.config.json'), JSON.stringify(config, null, 2))
  const failure = failureOf(spawnSync('vendor/bin/drush', ['cache:rebuild'], { cwd: config.composerDir, encoding: 'utf8' }))
  if (failure) throw new Error(`The site's caches were not cleared: ${failure}`)
  const { lines, ...recorded } = await run('record', ['record', 'snapshot.config.json'])
  results.record = { ...recorded, ...figuresOf(lines, recorded.seconds) }
  save()
}
if (existsSync(path.join(snapshot, 'manifest.json'))) {
  results.snapshot = sizes()
  const { lines, ...verified } = await run('verify', ['verify', 'snapshot'])
  results.verify = { ...verified, said: lines.slice(0, 20) }
  save()
  results.engine = await engine()
  save()
}
console.log(JSON.stringify(results, null, 2))
