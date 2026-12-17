#!/usr/bin/env -S node --experimental-strip-types
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { composerPatches, drupalModules } from './composer.ts'
import { fromEnvironment } from './config.ts'
import type { ComposerJson } from './composer.ts'
import { crawl } from './crawl.ts'
import { negotiationOf } from './negotiation.ts'

/**
 * `node --experimental-strip-types cli.ts <config.json>`: the crawl options as JSON, with each `${NAME}` read from the
 * environment, `oracleFile` a path of one
 * request per line, and `drush` as `{ bin, cwd }` to read what JSON:API refuses every user.
 */
const config = fromEnvironment(JSON.parse(readFileSync(process.argv[2]!, 'utf8'))) as Parameters<typeof crawl>[0] & { oracleFile?: string, writesFile?: string, composerDir?: string, patched?: boolean, drush?: { bin: string, cwd: string }, excludeUsers?: string[] }
const scripts = config.writesFile ? JSON.parse(readFileSync(config.writesFile, 'utf8')) as Parameters<typeof crawl>[0]['writes'] : undefined

const drush = (script: string): string => {
  try {
    return execFileSync(config.drush!.bin, ['php-eval', script], { cwd: config.drush!.cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim().split('\n').pop() || ''
  } catch (err) {
    const failure = err as { stderr?: string, stdout?: string }
    throw new Error(`drush php-eval failed:\n${(failure.stderr || '').slice(-1500)}\n${(failure.stdout || '').slice(-500)}\nscript: ${script.slice(0, 400)}`)
  }
}
/** A value as a PHP expression: JSON decoded into arrays, so a string, a list and a map all read as PHP writes them. */
const php = (value: unknown): string => `json_decode('${JSON.stringify(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}', TRUE)`

// The accounts and consumers the preset signs in, created in the Drupal before the crawl so the oracle is real.
if (config.identities && config.drush) {
  for (const account of config.identities.accounts) {
    drush(`$types = \\Drupal::entityTypeManager(); $users = $types->getStorage('user')->loadByProperties(['name' => ${php(account.name)}]); $user = reset($users) ?: $types->getStorage('user')->create(['name' => ${php(account.name)}, 'mail' => ${php(`${account.name}@example.com`)}, 'status' => 1]); ${account.password !== undefined ? `$user->setPassword(${php(account.password)});` : ''} foreach (${php(account.roles || [])} as $role) $user->addRole($role); $user->save(); print 'ok';`)
  }
  for (const consumer of config.identities.consumers) {
    const scopes = Object.entries(consumer.scopes || {})
    drush(`use Drupal\\simple_oauth\\Entity\\Oauth2Scope; use Drupal\\simple_oauth\\Oauth2ScopeInterface;
      foreach (${php(scopes)} as [$id, $role]) { $scope = Oauth2Scope::load($id); if ($scope) { $scope->set('granularity_configuration', ['role' => $role]); $scope->save(); } else Oauth2Scope::create(['id' => $id, 'name' => $id, 'description' => $id, 'grant_types' => ['client_credentials' => ['status' => TRUE, 'description' => $id], 'password' => ['status' => TRUE, 'description' => $id], 'authorization_code' => ['status' => TRUE, 'description' => $id], 'refresh_token' => ['status' => TRUE, 'description' => $id]], 'umbrella' => FALSE, 'granularity_id' => Oauth2ScopeInterface::GRANULARITY_ROLE, 'granularity_configuration' => ['role' => $role]])->save(); }
      $types = \\Drupal::entityTypeManager(); $consumers = $types->getStorage('consumer')->loadByProperties(['client_id' => ${php(consumer.clientId)}]); $c = reset($consumers) ?: $types->getStorage('consumer')->create(['client_id' => ${php(consumer.clientId)}, 'label' => ${php(consumer.clientId)}]);
      ${consumer.secret !== undefined ? `$c->set('secret', ${php(consumer.secret)});` : ''} $c->set('confidential', ${consumer.confidential ? 'TRUE' : 'FALSE'}); $c->set('pkce', ${consumer.pkce ? 'TRUE' : 'FALSE'}); $c->set('grant_types', ${php(consumer.grants)}); $c->set('redirect', ${php(consumer.redirectUris || [])}); $c->set('scopes', array_map(fn($id) => ['scope_id' => $id], array_keys(${php(consumer.scopes || {})})));
      ${consumer.user ? `$users = $types->getStorage('user')->loadByProperties(['name' => ${php(consumer.user)}]); if ($u = reset($users)) $c->set('user_id', $u->id());` : ''} $c->save(); print 'ok';`)
  }
}
const oracle = config.oracleFile ? readFileSync(config.oracleFile, 'utf8').split('\n').map((line) => line.trim()).filter((line) => line && !line.startsWith('#')) : undefined

/** A config entity's array as JSON:API's attributes: `id` is `drupal_internal__id`, `uuid` and `_core` are not attributes. */
const attributesOf = (entity: Record<string, unknown>): Record<string, unknown> => {
  const { uuid: _uuid, _core, id, ...rest } = entity
  return { ...rest, ...(id !== undefined ? { drupal_internal__id: id } : {}) }
}

// Config entities only: a content entity's array holds its fields as lists of values, which is not JSON:API's shape.
const phantomData = config.drush
  ? async (entityType: string, uuid: string): Promise<Record<string, unknown> | undefined> => {
      // Both reach PHP inside a string, and the UUID comes from a response: anything else is not an entity to ask for.
      if (!/^[a-z0-9_]+$/.test(entityType) || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(uuid)) return undefined
      const script = `$e = \\Drupal::service('entity.repository')->loadEntityByUuid('${entityType}', '${uuid}'); print json_encode($e instanceof \\Drupal\\Core\\Config\\Entity\\ConfigEntityInterface ? $e->toArray() : null);`
      const out = execFileSync(config.drush!.bin, ['php-eval', script], { cwd: config.drush!.cwd, encoding: 'utf8' }).trim().split('\n').pop() || 'null'
      const entity = JSON.parse(out) as Record<string, unknown> | null
      return entity ? attributesOf(entity) : undefined
    }
  : undefined

const negotiation = config.drush ? negotiationOf(drush) : undefined

// The build's own user, which the site has only because the build crawls as it.
const excludeUsers = new Set(config.excludeUsers || [])
const exclude = excludeUsers.size
  ? (resource: Parameters<NonNullable<Parameters<typeof crawl>[0]['exclude']>>[0]): boolean => resource.type === 'user--user' && excludeUsers.has(String((resource.attributes as { name?: string } | undefined)?.name))
  : undefined

// What the site really runs, from its own lock file, so a preset cannot misstate it. Patches are applied by composer.
if (config.patched && !config.composerDir) {
  console.error('`patched` reads the patches from composer: set `composerDir` too.')
  process.exit(1)
}
const composer = config.composerDir
  ? {
      lock: JSON.parse(readFileSync(`${config.composerDir}/composer.lock`, 'utf8')) as { packages: Array<{ name: string, version: string }> },
      json: JSON.parse(readFileSync(`${config.composerDir}/composer.json`, 'utf8')) as ComposerJson,
    }
  : undefined
// The point of reading the lock is that the version is not stated by hand, so a lock without core stops the build.
const lockedCore = (packages: Array<{ name: string, version: string }>): string => {
  const core = packages.find((item) => item.name === 'drupal/core' || item.name === 'drupal/core-recommended')?.version
  if (!core) {
    console.error(`${config.composerDir}/composer.lock names no drupal/core: the build will not state the core version by hand.`)
    process.exit(1)
  }
  return core
}
const drupal = composer
  ? {
      ...config.drupal,
      core: lockedCore(composer.lock.packages),
      modules: drupalModules(composer.lock.packages),
      ...(config.patched ? { patches: composerPatches(config.composerDir!, composer.json) } : {}),
    }
  : config.drupal
// From the fix for SA-CORE-2026-020 JSON:API names what it omits only in debug mode. Without the omissions the build
// cannot learn what takes a place in a page without being served, so a site that has the parameter must turn it on.
const debug = config.drush ? drush(`$c = \\Drupal::getContainer(); print $c->hasParameter('jsonapi.debug') ? json_encode((bool) $c->getParameter('jsonapi.debug')) : 'null';`) : 'null'
if (debug === 'false') {
  console.error('The site has jsonapi.debug off, so JSON:API names nothing it omits. Set it to true in the site\'s services.yml, rebuild its caches, and build again.')
  process.exit(1)
}
if (debug === 'true') Object.assign(drupal, { jsonapiDebug: true })
const manifest = await crawl({ ...config, drupal, ...(oracle ? { oracle } : {}), ...(scripts ? { writes: scripts } : {}), ...(phantomData ? { phantomData } : {}), ...(exclude ? { exclude } : {}), ...(negotiation ? { negotiation } : {}) })
console.log(`built ${manifest.preset} from Drupal ${manifest.drupal.core}: ${Object.keys(manifest.files).length} files`)
