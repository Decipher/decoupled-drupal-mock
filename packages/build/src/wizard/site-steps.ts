// The steps of the wizard about the site: the notice, its address and what it tells, production and languages.
import { existsSync } from 'node:fs'
import { drupalOf, UNKNOWN } from '../commands/shared.ts'
import { checkValues } from '../config/values.ts'
import { ConfigError } from '../exit.ts'
import { BY_NAME, mayBeProduction, PRODUCTION_POLITENESS } from '../production.ts'
import { pathsOn } from '../record/context.ts'
import { DEFAULTS } from '../sanitize/defaults.ts'
import { createPolicy, decideType } from '../sanitize/policy.ts'
import { NODE_ACCESS_PROJECTS } from '../sanitize/unpublished.ts'
import { detectSite, readLinks } from './detect.ts'
import type { Detected } from './detect.ts'
import { Back } from './questions.ts'
import { Declined, mendable, openSite } from './session.ts'
import type { Session } from './session.ts'

const PAGES = 'https://github.com/Decipher/decoupled-drupal-mock/blob/1.0.x'

/** The first screen: what the wizard does, how it was made and who is responsible for a snapshot. */
const NOTICE = [
  '`init` asks about a Drupal site and writes a config for `record`. It only reads the site.',
  '',
  'Built by a human using an AI assistant. Much of the code and documentation was written with an AI coding assistant, directed and reviewed by its maintainer. The mock\'s answers are checked against answers recorded from a real Drupal.',
  'The sanitization rules were written the same way. They are a best effort: read the report before you share a snapshot.',
  `  ${PAGES}/CONTRIBUTING.md#ai-use`,
  '',
  'A snapshot is a copy of the site\'s data. Whoever makes it and whoever shares it is responsible for it.',
  `  ${PAGES}/docs/sanitization.md`,
  '',
  'Press return for the answer in brackets. Answer `back` to go back one step.',
]

/** What to say of a problem in a text, where checking it throws. */
const problemOf = (check: () => void): string | undefined => {
  try {
    check()
    return undefined
  } catch (err) {
    return (err as Error).message
  }
}

/**
 * Step 1: the notice. It also asks before an earlier config is replaced, so nobody answers the rest for nothing.
 *
 * @param path - The file of the config.
 * @param replacing - Whether there is one.
 */
export const noticeStep = (path: string, replacing: boolean) => async ({ io, questions }: Session): Promise<void> => {
  for (const line of NOTICE) io.stdout(line)
  if (replacing && !await questions.confirm(`${path} exists. Replace it?`, false)) throw new Declined(`${path} was left as it is.`)
  if (!replacing && !await questions.confirm('Go on?', true)) throw new Declined('Nothing was written.')
}

/** The address of a site as the config has it. */
const plainAddress = (given: string): string => given.replace(/\/+$/, '')

const checkSite = (given: string): string | undefined => problemOf(() => {
  checkValues({ baseUrl: given })
  if (/[?#]/.test(given)) throw new ConfigError('Give the address of the site alone, without a query.')
})

/** The types that hold what customers entered, of the ones the rules leave out. */
const customerTypes = (links: Detected['links']): string[] => {
  const policy = createPolicy({}, DEFAULTS)
  return Object.keys(links).filter((type) => /^commerce_|^order/.test(type) && decideType(policy, type).action === 'drop')
}

const showDetected = ({ io }: Session, { links, modules, core }: Detected): void => {
  io.stdout(`The site answers with a JSON:API index of ${Object.keys(links).length} types.`)
  io.stdout(core ? `  Drupal ${core.major}: ${core.how}` : '  The version of Drupal: the site does not say.')
  for (const { name, how } of modules) io.stdout(`  ${name}: ${how}`)
  const customers = customerTypes(links)
  if (customers.length) io.stdout(`Commerce holds data of customers in ${customers.join(', ')}. The rules leave these out.`)
}

/** Reads a list of modules, each a name or a name and its version. */
const modulesIn = (answer: string): Record<string, string> => Object.fromEntries(answer.split(/[\s,]+/).filter(Boolean).map((word) => {
  const [name, version = UNKNOWN] = word.split('@')
  return [name!, version || UNKNOWN]
}))

const checkModules = (answer: string): string | undefined => {
  const wrong = answer.split(/[\s,]+/).filter(Boolean).find((word) => !/^[a-z][a-z0-9_]*(?:@[^@]*)?$/.test(word))
  return wrong && `${wrong} is not the name of a module, such as decoupled_router or decoupled_router@2.0.6.`
}

/** Asks what the site runs, which no visitor can read: from its lock file, or by hand. */
const askVersions = async ({ io, questions, draft }: Session): Promise<void> => {
  const read = (dir: string): ReturnType<typeof drupalOf> => drupalOf({ composerDir: dir })
  const isHere = existsSync('composer.lock') && !problemOf(() => read('.'))
  io.stdout('The exact version of core and the modules cannot be read from outside. The lock file of the site has them.')
  const dir = await questions.text('Folder with the composer.json and composer.lock of the site', { initial: isHere ? '.' : '', check: (answer) => answer ? problemOf(() => read(answer)) : undefined })
  if (dir) {
    const { core, modules } = read(dir)
    io.stdout(`The lock file has Drupal ${core} and ${Object.keys(modules).length} projects.`)
    draft.composerDir = dir
  } else {
    draft.composerDir = undefined
  }
  const profile = await questions.text('Install profile, or `unknown`', { initial: UNKNOWN })
  const given = profile === UNKNOWN ? {} : { profile }
  if (dir) {
    draft.drupal = given
    return
  }
  const core = await questions.text('Version of core, such as 11.5.1, or `unknown`. The mock goes by it to say what it leaves out of a list', { initial: UNKNOWN, check: (answer) => answer === UNKNOWN || /^\d+\.\d+\S*$/.test(answer) ? undefined : 'Give all of the version, such as 11.5.1, or `unknown`.' })
  io.stdout(`Name each contributed module, with its version where you know it. One that decides who reads a node matters most, such as ${NODE_ACCESS_PROJECTS.slice(0, 5).join(', ')}.`)
  const found = [...new Set(draft.detected!.modules.map(({ project }) => project))]
  const modules = modulesIn(await questions.text('Modules', { initial: found.join(' '), check: checkModules }))
  draft.drupal = { core, ...given, modules }
}

/** Step 2: the address, and what the site tells there. It asks again until there is a JSON:API index. */
export const siteStep = async (session: Session): Promise<void> => {
  const { io, questions, draft } = session
  for (;;) {
    const baseUrl = plainAddress(await questions.text('Address of the site', { ...(draft.baseUrl ? { initial: draft.baseUrl } : {}), check: checkSite }))
    try {
      draft.detected = await detectSite(openSite(session, baseUrl), pathsOn(baseUrl))
      // What was said of the languages of another site is no default for this one.
      if (draft.baseUrl !== baseUrl) draft.languages = draft.defaultLanguage = undefined
      draft.baseUrl = baseUrl
      break
    } catch (err) {
      io.stdout(`The address did not answer with a JSON:API index. ${mendable(err)}`)
    }
  }
  showDetected(session, draft.detected)
  await askVersions(session)
}

/** Step 3: whether the site may be production. It asks nothing about one whose name says that it is a copy. */
export const productionStep = async ({ io, questions, draft }: Session): Promise<void> => {
  const { hostname } = new URL(draft.baseUrl!)
  if (!mayBeProduction(draft.baseUrl!)) {
    io.stdout(`The host name ${hostname} is one of a copy or a private network, so the site is not taken for production. ${BY_NAME}`)
    return
  }
  io.stdout(`The site at ${hostname} may be production. ${BY_NAME} A copy is the better one to record. This one is read with a wait of ${PRODUCTION_POLITENESS.delayMs} ms between requests.`)
  if (!await questions.confirm('Read this site?', true)) throw new Back()
}

/** Languages as they are asked for: `en, es=es`, where one without a prefix is its langcode alone. */
const languagesText = (languages: Record<string, string>): string => Object.entries(languages).map(([langcode, prefix]) => prefix ? `${langcode}=${prefix}` : langcode).join(', ')

const languagesIn = (answer: string): Record<string, string> => Object.fromEntries(answer.split(/[\s,]+/).filter(Boolean).map((word) => {
  const [langcode, prefix = ''] = word.split('=')
  return [langcode!, prefix]
}))

const checkLanguages = (answer: string): string | undefined => {
  const words = answer.split(/[\s,]+/).filter(Boolean)
  const prefixes = Object.values(languagesIn(answer))
  if (!words.length || words.some((word) => !/^[a-z][\w-]*(?:=[^=/?#]*)?$/i.test(word))) return 'Write each language as its langcode, or as its langcode and prefix, such as `en, es=es`.'
  return new Set(prefixes).size === prefixes.length && prefixes.length === words.length ? undefined : 'Each language needs a prefix of its own, and one of them can have none.'
}

const showLanguages = ({ io }: Session, found: Detected['languages']): void => {
  if (!found) io.stdout('No answer of the site names its language, so give each one with its prefix.')
  else {
    io.stdout(`Languages, as the site has them: ${Object.entries(found.languages).map(([langcode, prefix]) => `${langcode} (${prefix ? `/${prefix}` : 'no prefix'})`).join(', ')}.`)
    if (found.hidden) io.stdout('The site has a list of languages that a visitor may not read. Add each other language with its prefix.')
    if (found.unplaced.length) io.stdout(`The site lists ${found.unplaced.join(', ')} too, under a prefix that is not the langcode. Add each with its prefix.`)
  }
  io.stdout('A site with a domain for each language is not supported. One language of it can be recorded, at its own domain.')
}

/** Step 4: the languages. What the operator adds is tried on the site. */
export const languagesStep = async (session: Session): Promise<void> => {
  const { io, questions, draft } = session
  const found = draft.detected!.languages
  showLanguages(session, found)
  const known = languagesText(found?.languages ?? { en: '' })
  for (;;) {
    const answer = await questions.text('Languages, each with its prefix after `=`', { initial: draft.languages ? languagesText(draft.languages) : known, check: checkLanguages })
    const languages = languagesIn(answer)
    if (languagesText(languages) !== known) {
      try {
        await readLinks({ client: openSite(session, draft.baseUrl!), pathOf: pathsOn(draft.baseUrl!) }, languages)
      } catch (err) {
        io.stdout(mendable(err))
        if (!await questions.confirm('Use these languages all the same?', false)) continue
      }
    }
    draft.languages = languages
    break
  }
  const names = Object.keys(draft.languages)
  const main = found && names.includes(found.defaultLanguage) ? found.defaultLanguage : names[0]!
  draft.defaultLanguage = names.length === 1 ? main : await questions.text('Default language', { initial: main, check: (answer) => names.includes(answer) ? undefined : `Name one of ${names.join(', ')}.` })
}
