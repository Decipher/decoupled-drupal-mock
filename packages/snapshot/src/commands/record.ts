// The `record` command: records a site and only reads it.
// Nothing it imports, directly or through another module, may sign an account in, write to the site or run drush.
import { SANITIZED } from '../args.ts'
import type { Options } from '../args.ts'
import { AUTHORING_KEYS } from '../config/index.ts'
import type { Config } from '../config/index.ts'
import { turnsOff } from '../config/profile.ts'
import { ConfigError, GuardError, StrictError } from '../exit.ts'
import { BY_NAME, mayBeProduction } from '../production.ts'
import { createContext } from '../record/context.ts'
import type { RecordContext } from '../record/context.ts'
import { gapCount } from '../record/gaps.ts'
import { probeCount } from '../record/hidden-fields.ts'
import { recordSite } from '../record/index.ts'
import { finish, madeBy } from '../record/manifest.ts'
import { planOf } from '../record/plan.ts'
import { checkToken, NOTHING_ADDED, readMore } from '../record/reader.ts'
import { keepReport } from '../record/report.ts'
import { askedAs } from '../record/requests.ts'
import { reasonOf, saidBy } from '../record/site-reason.ts'
import { DEFAULTS } from '../sanitize/defaults.ts'
import { totalOf } from '../sanitize/findings.ts'
import type { SanitizeRules } from '../sanitize/policy.ts'
import { canBeUnpublished, entityOf } from '../sanitize/unpublished.ts'
import { skippedTable, totalsOf } from '../site/ledger.ts'
import { noticesOf, politenessOf } from './politeness.ts'
import { loadConfig, optionsOf, UNKNOWN, withLedger } from './shared.ts'
import type { CommandIo, Environment } from './shared.ts'

const AUTHOR = 'The `author` command does that. `record` only reads the site.'

/** The types whose collection the site failed to answer, each once with the languages it failed in. */
const brokenTable = ({ broken = [], languages, sanitizer, findings }: RecordContext): string[] => {
  const found = new Map<string, string[]>()
  const reasons = new Map<string, string>()
  for (const { langcode, href, status, body } of broken) {
    const type = Object.entries(languages[langcode]!.links).find(([, link]) => link?.href === href)![0]
    found.set(type, [...new Set([...(found.get(type) ?? []), `${status} in ${langcode}`])])
    // A sanitized recording that stopped early does not know yet which names it replaces.
    const reason = sanitizer && !findings ? undefined : reasonOf(body, findings?.mask)
    if (reason && !reasons.has(type)) reasons.set(type, reason)
  }
  return found.size ? ['Collections the site failed to answer. They are left out, or taken as closed to visitors if the administrator read them:', ...[...found].map(([type, failures]) => `  ${type}: ${failures.join(', ')}${reasons.has(type) ? `.${saidBy(reasons.get(type))}` : ''}`)] : []
}

/** Printed in place of `SANITIZED`, and on standard error, when the config turns sanitizing off. */
const UNSANITIZED = 'Nothing is sanitized: the snapshot is a full copy of what the reader could read.'

/** Printed when the config turns the probe of hidden fields off. */
const HIDDEN_FIELDS_OFF = 'With `hiddenFields` off, no filter or sort is tried by a field that a reader cannot see. The mock will say such a field does not exist, where Drupal may refuse it or answer an empty list.'

/** Printed when the config keeps unpublished content. */
const UNPUBLISHED_ON = 'With `sanitize.unpublished` on, whoever gets the snapshot can read every draft in it. Take the setting out of the config, or set it to `drop`, to leave drafts out.'

/** The entity types that the built-in table keeps or drops whole. Those are accounts, configuration and private records, and none has drafts. */
const WITHOUT_DRAFTS = new Set(DEFAULTS.filter(({ action }) => action === 'keep' || action === 'drop').flatMap(({ types }) => types.map(entityOf)))

/** Printed when rules of the config keep types whole, with their drafts. */
const draftsKept = (types: NonNullable<SanitizeRules['types']>): string[] => {
  const rules = Object.entries(types).filter(([type, action]) => action === 'keep' && canBeUnpublished(type) && !WITHOUT_DRAFTS.has(entityOf(type))).map(([type]) => `\`${type}\``)
  return rules.length ? [`With \`keep\` for ${rules.join(', ')} in \`sanitize.types\`, drafts are kept too, whatever \`sanitize.unpublished\` says. Whoever gets the snapshot can read every one of them. Set \`permitted\` in its place to go by \`sanitize.unpublished\`.`] : []
}

/** What the config keeps of unpublished content, the accounts and the files that it would not by default. A visitor reads nothing unpublished to keep. */
const keptWarnings = ({ unpublished = 'drop', types = {}, users: { keep, anonymise } = {}, files }: SanitizeRules, asAdministrator: boolean): string[] => [
  ...(asAdministrator && unpublished !== 'drop' ? [UNPUBLISHED_ON] : []),
  ...(asAdministrator ? draftsKept(types) : []),
  ...(anonymise === false ? ['With `sanitize.users.anonymise` off, the snapshot has the real names and addresses of the accounts it keeps. Use it for a site of test accounts alone.'] : []),
  ...(keep === 'all' ? ['With `sanitize.users.keep` at `all`, the snapshot has every account of the site. By default it has the ones its content refers to.'] : []),
  ...(files?.hashNames === false ? ['With `sanitize.files.hashNames` off, the public files keep their names, which can be the names of people.'] : []),
]

/** Printed when the config says where the recorded requests go and names none to record. */
const NO_REQUESTS = 'The config has `oracleOut` and no `requests`, so no request is recorded and nothing is written there. Name the file of requests in `requests`, or take `oracleOut` out.'

/** Refuses a config with a key of the `author` command, before its references are read, as a reader may not have them. */
const refuseAuthoring = (given: unknown): void => {
  const found = AUTHORING_KEYS.filter((key) => Object.hasOwn(Object(given) as object, key)).map((key) => `\`${key}\``)
  if (found.length) throw new ConfigError(`The config has ${found.join(', ')}, which ${found.length > 1 ? 'are' : 'is'} for signing accounts in, running drush or writing to the site. ${AUTHOR}`)
}

/** Refuses a request that names an account, which the recording would only come to at its end. */
const refuseAccounts = (requests: string[] | undefined): void => {
  const name = requests?.map((line) => askedAs(line)[0]).find(Boolean)
  if (name) throw new ConfigError(`The requests file asks as ${name}, which takes a sign-in. ${AUTHOR}`)
}

/**
 * Decides how a site is read, and whether one that may be production is read at all.
 *
 * @param config - The config.
 * @param io - Where the warning and the rules go.
 * @returns The config, with the politeness the site is read with.
 * @throws {GuardError} When it would be read as an administrator, and the config does not allow that.
 */
const guardProduction = (config: Config, io: CommandIo): Config => {
  const politeness = politenessOf(config)
  if (mayBeProduction(config.baseUrl)) {
    if (config.auth && !config.allowProduction) throw new GuardError(`The site at \`site\` may be production, and this would read it as an administrator. Record a copy. ${BY_NAME} To go on, set \`"allowProduction": true\` in the config.`)
    io.stderr(`The site at \`site\` may be production. It is read with a wait of ${politeness.delayMs} ms between requests, which \`politeness.delayMs\` sets. ${BY_NAME}`)
  }
  for (const notice of noticesOf(politeness)) io.stdout(notice)
  return { ...config, politeness }
}

/** Stops a run whose checks found something, before anything is written. The lines above it say where. */
const refuseFindings = ({ findings }: RecordContext): void => {
  if (!findings) return
  const { sweep: { hits }, unusedRules } = findings
  const found = [
    ...unusedRules.map((rule) => `\`${rule}\` matched nothing on the site.`),
    ...([['configuration', 'in configuration'], ['file', 'in the folder or the name of a file'], ['joined', 'inside a longer word']] as const)
      .map(([outcome, where]) => [totalOf(hits[outcome]), where] as const).filter(([count]) => count).map(([count, where]) => `${count} replaced values are left ${where}.`),
  ]
  if (found.length) throw new StrictError([...found, 'No snapshot was written, as `--strict` was given.'].join('\n'))
}

/**
 * Runs `record <config>`. A config without `access` is read as a visitor, and no credentials are sent. One with it is
 * read as an administrator, then again as a visitor. With `--plan` it reads the index alone, and prints what it would do.
 *
 * @param path - The config's file.
 * @param env - The environment its references are read from.
 * @param io - Where lines are printed.
 * @param flags - The options it was given.
 */
export const recordCommand = async (path: string, env: Environment, io: CommandIo, flags: Options): Promise<void> => {
  let off = false
  const config = guardProduction(loadConfig(path, env, io, (written) => {
    off = turnsOff(written)
    if (off) io.stderr(UNSANITIZED)
    else io.stdout(SANITIZED)
    refuseAuthoring(written)
  }), io)
  const { sanitize = {}, ...given } = optionsOf(config, io.stdout)
  // `init` writes the modules that it found by looking at the site as `unknown`, and there can be others.
  const modulesUnknown = !config.composerDir && Object.values(given.drupal.modules).every((version) => version === UNKNOWN)
  const options = { hiddenFields: true, ...given, ...(modulesUnknown ? { modulesUnknown } : {}), ...(off ? {} : { sanitize }) }
  const kept = keptWarnings(sanitize, !!config.auth)
  const warnings = [...(mayBeProduction(config.baseUrl) ? ['The site may be production. Record a copy of it where there is one.'] : []), ...(off ? [UNSANITIZED] : kept)]
  for (const warning of kept) io.stderr(warning)
  if (config.oracleOut !== undefined && config.oracleFile === undefined) io.stderr(NO_REQUESTS)
  if (!options.hiddenFields) io.stdout(HIDDEN_FIELDS_OFF)
  refuseAccounts(options.oracle)
  if (flags.has('--plan')) {
    await withLedger(io, async (setup) => { for (const line of await planOf(options, { ...setup, mode: 'read-only' }, warnings)) io.stdout(line) })
    return
  }
  let context: RecordContext | undefined
  await withLedger(io, async (setup) => {
    context = await createContext(options, { ...setup, mode: 'read-only' }, io.progress)
    if (context.hasToken) await checkToken(context)
    await recordSite(context)
    if (flags.has('--strict')) refuseFindings(context)
    const { summary, warnings: found } = keepReport(context, { warnings, date: new Date() })
    const manifest = finish(context, madeBy(context))
    io.stdout(`recorded ${manifest.preset} from Drupal ${manifest.drupal.core}: ${Object.keys(manifest.files).length} files`)
    if (context.hasToken && !readMore(context)) io.stdout(NOTHING_ADDED)
    for (const line of found) io.stderr(line)
    for (const line of summary) io.stdout(line)
  }, (client) => {
    // The client refuses every other request that is not a read, so what is left is for the token.
    const { reads, others } = totalsOf(client.ledger())
    return [...(context ? brokenTable(context) : []), ...skippedTable(client.skipped()), ...(context ? [...probeCount(context.languages, context.options.defaultLanguage), ...context.failing?.lines() ?? [], ...gapCount(context.languages)] : []), ...client.summary(), `GET and HEAD requests: ${reads}. Token requests: ${others}.`]
  })
}
