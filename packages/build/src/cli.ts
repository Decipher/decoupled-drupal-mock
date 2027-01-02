#!/usr/bin/env -S node --experimental-strip-types
// The crawl command: reads the config, asks the site what JSON:API does not serve, and calls the crawl.
// It must not start a process or send a request itself.
import { readFileSync, realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { composerPatches, drupalModules } from './composer.ts'
import { readConfig } from './config/index.ts'
import type { ComposerJson } from './composer.ts'
import { crawl } from './crawl.ts'
import type { CrawlOptions } from './crawl.ts'
import { negotiationOf } from './negotiation.ts'
import { phantomReader } from './phantom.ts'
import { createIdentities, drushRunner, jsonapiDebug } from './site/drush.ts'
import type { Drush, DrushSite } from './site/drush.ts'

/** What the command needs from outside, so a test can replace it. */
export interface Io {
  /** Prints one line to standard output. */
  stdout: (line: string) => void
  /** Prints one line to standard error. */
  stderr: (line: string) => void
  /** Makes the function that runs PHP on the config's site. Called only when the config has `drush`. */
  drush: (site: DrushSite) => Drush
  /** Records the site. */
  crawl: typeof crawl
}

/**
 * Runs `cli.ts <config.json>`. `config/schema.json` lists the keys of the config, and each `${NAME}` in it is read from
 * the environment. A config with a problem stops the command before it asks the site anything. What
 * the files it names hold, and whether each account it reads as has a password, may be found out later.
 *
 * @param argv - The arguments after the script's name.
 * @param env - The environment the config's references are read from.
 * @param io - Where lines are printed, and what runs drush and the crawl.
 * @returns The exit code. A config that cannot be read, a drush failure and a crawl failure all reject.
 */
export const main = async (argv: string[], env: Record<string, string | undefined>, io: Io): Promise<number> => {
  const read = readConfig(JSON.parse(readFileSync(argv[0]!, 'utf8')), env)
  if ('problems' in read) {
    io.stderr(`${argv[0]} has ${read.problems.length === 1 ? 'a problem' : `${read.problems.length} problems`}:`)
    for (const problem of read.problems) io.stderr(`  ${problem}`)
    return 1
  }
  const { config, notices } = read
  for (const notice of notices) io.stdout(notice)
  // Checked before drush is made, as the accounts below are created on the site.
  if (config.patched && !config.composerDir) {
    io.stderr('`patched` reads the patches from composer: set `composerDir` too.')
    return 1
  }
  const scripts = config.writesFile ? JSON.parse(readFileSync(config.writesFile, 'utf8')) as CrawlOptions['writes'] : undefined
  const drush = config.drush ? io.drush(config.drush) : undefined

  // The accounts and consumers the preset signs in, created in the Drupal before the crawl so the oracle is real.
  if (config.identities && drush) createIdentities(drush, config.identities)
  const oracle = config.oracleFile ? readFileSync(config.oracleFile, 'utf8').split('\n').map((line) => line.trim()).filter((line) => line && !line.startsWith('#')) : undefined

  const phantomData = drush ? phantomReader(drush) : undefined

  const negotiation = drush ? negotiationOf(drush) : undefined

  // The build's own user, which the site has only because the build crawls as it.
  const excludeUsers = new Set(config.excludeUsers || [])
  const exclude = excludeUsers.size
    ? (resource: Parameters<NonNullable<CrawlOptions['exclude']>>[0]): boolean => resource.type === 'user--user' && excludeUsers.has(String((resource.attributes as { name?: string } | undefined)?.name))
    : undefined

  // What the site really runs, from its own lock file, so a preset cannot misstate it. Patches are applied by composer.
  let drupal = config.drupal
  if (config.composerDir) {
    const { packages } = JSON.parse(readFileSync(`${config.composerDir}/composer.lock`, 'utf8')) as { packages: Array<{ name: string, version: string }> }
    const json = JSON.parse(readFileSync(`${config.composerDir}/composer.json`, 'utf8')) as ComposerJson
    // The point of reading the lock is that the version is not stated by hand, so a lock without core stops the build.
    const core = packages.find((item) => item.name === 'drupal/core' || item.name === 'drupal/core-recommended')?.version
    if (!core) {
      io.stderr(`${config.composerDir}/composer.lock names no drupal/core: the build will not state the core version by hand.`)
      return 1
    }
    drupal = { ...config.drupal, core, modules: drupalModules(packages), ...(config.patched ? { patches: composerPatches(config.composerDir, json) } : {}) }
  }
  // From the fix for SA-CORE-2026-020 JSON:API names what it omits only in debug mode. Without the omissions the build
  // cannot learn what takes a place in a page without being served, so a site that has the parameter must turn it on.
  const debug = drush ? jsonapiDebug(drush) : 'null'
  if (debug === 'false') {
    io.stderr('The site has jsonapi.debug off, so JSON:API names nothing it omits. Set it to true in the site\'s services.yml, rebuild its caches, and build again.')
    return 1
  }
  if (debug === 'true') Object.assign(drupal, { jsonapiDebug: true })
  const manifest = await io.crawl({ ...config, drupal, log: io.stdout, ...(oracle ? { oracle } : {}), ...(scripts ? { writes: scripts } : {}), ...(phantomData ? { phantomData } : {}), ...(exclude ? { exclude } : {}), ...(negotiation ? { negotiation } : {}) })
  io.stdout(`built ${manifest.preset} from Drupal ${manifest.drupal.core}: ${Object.keys(manifest.files).length} files`)
  return 0
}

/* c8 ignore start */
// The package's bin is a link to this file, so the paths are compared with links resolved.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const code = await main(process.argv.slice(2), process.env, { stdout: (line) => console.log(line), stderr: (line) => console.error(line), drush: drushRunner, crawl })
  if (code) process.exit(code)
}
/* c8 ignore stop */
