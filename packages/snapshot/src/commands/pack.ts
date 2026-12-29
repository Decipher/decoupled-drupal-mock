// The `pack` command: writes a package around a finished snapshot, which npm installs and the mock serves as it does a
// preset. It works from the files alone. It must not send a request, publish anything or take a file from elsewhere.
import { UsageError } from '../args.ts'
import type { Options } from '../args.ts'
import { openSnapshot } from '../compare/folder.ts'
import type { Finished } from '../compare/folder.ts'
import { ConfigError, GuardError } from '../exit.ts'
import { recordingFiles, reportFiles, snapshotFiles } from '../pack/contents.ts'
import { engineFor, hasReadingRules } from '../pack/engine.ts'
import { readmeOf } from '../pack/readme.ts'
import { COMMAND_MODE, ENGINE, packageFiles } from '../pack/template.ts'
import { checkFree, writePackage } from '../write/package.ts'
import type { CommandIo } from './shared.ts'

const KEYWORDS = ['drupal', 'decoupled', 'jsonapi', 'mock', 'testing', 'fixtures']
const NAME = /^@[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*$/
const NUMBER = '(?:0|[1-9]\\d*)'
const LABEL = `(?:${NUMBER}|\\d*[a-zA-Z-][0-9a-zA-Z-]*)`
const VERSION = new RegExp(`^${NUMBER}\\.${NUMBER}\\.${NUMBER}(?:-${LABEL}(?:\\.${LABEL})*)?(?:\\+[0-9a-zA-Z-]+(?:\\.[0-9a-zA-Z-]+)*)?$`)
/** The registry that npm and Yarn publish to when nothing names another, under each of its names. */
const PUBLIC_HOST = /(^|\.)(npmjs\.(org|com)|yarnpkg\.com)\.?$/

const nameOf = (options: Options): string => {
  const name = options.get('--name')
  if (!name) throw new UsageError('`pack` needs --name=<@scope/name>, the name of the package.')
  if (!NAME.test(name)) throw new ConfigError('--name must have a scope, as @scope/name in lower case. A scope can be kept to your own registry.')
  return name
}

/** The address of `--registry` as it is written to the package. */
const registryOf = (options: Options): string | undefined => {
  const given = options.get('--registry')
  if (given === undefined) return undefined
  const url = URL.canParse(given) ? new URL(given) : undefined
  if (!url || !/^https?:$/.test(url.protocol) || url.username || url.password || url.search || url.hash) throw new ConfigError('--registry must be a full address, such as https://npm.example.org, without a password or a query.')
  if (PUBLIC_HOST.test(url.hostname)) throw new GuardError('--registry is the public npm registry, where anybody could read the snapshot. Name a registry of your own.')
  return given
}

/** The version of `--version`, or none where the date of the snapshot is to be it. */
const versionOf = (options: Options): string | undefined => {
  const given = options.get('--version')
  if (given !== undefined && !VERSION.test(given)) throw new ConfigError('--version must be a version as npm takes it, such as 1.2.3 or 2027.3.4.')
  return given
}

/** The day a snapshot was recorded on, in UTC as its manifest has the time. */
const dayOf = ({ built }: Finished['manifest']): Date | undefined => {
  const date = new Date(built ?? '')
  return Number.isNaN(date.getTime()) ? undefined : date
}

const dated = (day: Date | undefined): string => {
  if (!day) throw new ConfigError('The manifest has no date to take a version from. Give one, as --version=<version>.')
  return `${day.getUTCFullYear()}.${day.getUTCMonth() + 1}.${day.getUTCDate()}`
}

/** Refuses a snapshot that is not sanitized. One that does not say so counts as one, as it does for the mock. */
const checkSanitized = (path: string, { snapshot }: Finished['manifest'], options: Options): void => {
  const sanitized: unknown = snapshot?.sanitize?.sanitized
  if (sanitized === true || options.has('--allow-unsanitized')) return
  throw new GuardError(`${path} ${sanitized === false ? 'was recorded with sanitizing off' : 'does not say that it was sanitized'}, so it can hold the site's private data. Give --allow-unsanitized to pack it all the same.`)
}

/**
 * Runs `pack <snapshot>`.
 *
 * @param path - The folder of the snapshot.
 * @param io - Where lines are printed.
 * @param options - The options of the command line.
 * @throws {ConfigError} When an option has a mistake, or the snapshot is not whole.
 * @throws {GuardError} When the snapshot is not sanitized, or the package would go to the public registry.
 */
export const packCommand = (path: string, io: Pick<CommandIo, 'stdout' | 'stderr'>, options: Options): void => {
  const [name, given, registry] = [nameOf(options), versionOf(options), registryOf(options)]
  const opened = openSnapshot(path, 'packed')
  const { folder, manifest, files } = opened
  checkSanitized(path, manifest, options)
  const day = dayOf(manifest)
  const version = given ?? dated(day)
  const out = options.get('--out') ?? `${folder}.package`
  checkFree(out, folder)

  const held = snapshotFiles(path, opened)
  const recordings = options.has('--with-recordings') ? recordingFiles(path, opened) : undefined
  const report = options.has('--with-report') ? reportFiles(path, opened) : undefined
  const recorded = day?.toISOString().slice(0, 10)
  const hasRules = hasReadingRules(opened)
  const engine = engineFor(hasRules)
  const generated = packageFiles({
    kind: 'snapshot',
    name,
    version,
    description: `A snapshot of a Drupal site for ${ENGINE}${recorded ? `, recorded on ${recorded}` : ''}.`,
    keywords: KEYWORDS,
    engine,
    // What npm calls a package that gives nobody a licence. The content is the site's.
    license: 'UNLICENSED',
    folders: [...(recordings ? ['oracle'] : []), ...(report ? ['report'] : [])],
    // npm asks for the registry of the scope first, so a scope that is set to another one would win over `registry`.
    ...(registry ? { more: { publishConfig: { registry, [`${name.split('/')[0]}:registry`]: registry } } } : { private: true }),
  })
  writePackage(out, [...Object.entries(generated), ['README.md', readmeOf({ name, engine, recorded, recordings: !!recordings }, manifest)], ...held, ...recordings ?? [], ...report ?? []], { 'bin.js': COMMAND_MODE })

  const unlisted = files.length - held.size
  if (unlisted) io.stderr(`Files left out, as the manifest does not list them: ${unlisted}.`)
  io.stdout(`Wrote ${name} ${version} to ${out}. Files of the snapshot in it: ${held.size}.`)
  io.stdout(`It asks for ${ENGINE} ${engine}.`)
  if (hasRules) io.stdout('It has rules for who reads unpublished content. An earlier engine ignores them, and would show that content to every account that signs in.')
  io.stdout(registry ? `\`npm publish\` in that folder sends it to ${registry}.` : 'It is private, so `npm publish` refuses it. Give --registry=<url> to publish it to a registry of your own.')
  io.stdout('`npm pack` in that folder makes a tarball of it to hand on.')
}
