/**
 * What a recording learns of unpublished content: which copies are unpublished, whether the site has Content Moderation, and
 * how it answers for one. It puts the rules for who reads one with the access of each language. It logs types and counts.
 */

import type { Access, Resource } from 'decoupled-drupal-mock'
import type { Policy } from '../sanitize/policy.ts'
import { ANY_UNPUBLISHED, canBeUnpublished, entityOf, isGoverned, isUnpublished, rulesFor } from '../sanitize/unpublished.ts'
import type { ReadingRules } from '../sanitize/unpublished.ts'
import type { LanguageReading, RecordContext } from './context.ts'
import { isConfigType } from './hidden-fields.ts'
import { counted } from './progress.ts'
import { record, resourceLookups } from './routes.ts'

/** What a visitor may read of a type, with who else reads what is unpublished. The engine's own type has no word for it yet. */
export interface GovernedAccess extends Access {
  unpublished?: ReadingRules
}

/** The marker of the router's answer to the token, whose reader may read what is unpublished. */
export const AS_ADMINISTRATOR = '#administrator'
/** The marker of a visitor's own answer for a resource, which is no answer for anyone who signs in. */
export const AS_VISITOR = '#visitor'

/** The unpublished copies among what a language holds, by type. */
const copiesIn = (context: RecordContext, { resources }: LanguageReading): Array<[string, Resource[]]> => Object.entries(resources)
  .filter(([type, list]) => canBeUnpublished(type) && !isConfigType(context, type, list))
  .map(([type, list]): [string, Resource[]] => [type, list.filter(isUnpublished)]).filter(([, list]) => list.length)

/**
 * The ids of the unpublished copies that are kept, by type and by the language each copy is in. A list in a second language
 * has the default one's copy of what is not translated, so a copy goes by its own `langcode`.
 */
export const unpublishedCopies = (context: RecordContext): Map<string, Map<string, Set<string>>> => {
  const found = new Map<string, Map<string, Set<string>>>()
  for (const reading of Object.values(context.languages)) {
    for (const [type, list] of copiesIn(context, reading)) {
      const copies = found.get(type) ?? new Map<string, Set<string>>()
      found.set(type, copies)
      for (const { id, attributes } of list) {
        const langcode = String(attributes!.langcode ?? reading.langcode)
        copies.set(langcode, (copies.get(langcode) ?? new Set()).add(id))
      }
    }
  }
  return new Map([...found].sort(([a], [b]) => a < b ? -1 : 1))
}

const dependsOnModeration = ({ attributes }: Resource): boolean => !!(attributes?.dependencies as { module?: string[] } | undefined)?.module?.includes('content_moderation')

/** What shows that the site has Content Moderation, or nothing where it does not. It goes by all that was read. */
export const signsOfModeration = ({ options, languages }: RecordContext): string[] => {
  const read = Object.values(languages).flatMap(({ listed }) => Object.entries(listed))
  const has = (test: (resource: Resource) => boolean, isAsked: (type: string) => boolean = () => true): boolean => read.some(([type, list]) => isAsked(type) && list.some(test))
  return [
    ...(Object.hasOwn(options.drupal.modules, 'content_moderation') ? ['the module list names it'] : []),
    ...(has(dependsOnModeration) ? ['configuration depends on it'] : []),
    ...(has(({ attributes }) => Object.hasOwn(attributes ?? {}, 'moderation_state'), isGoverned) ? ['content has a `moderation_state`'] : []),
    ...(has(({ attributes }) => [attributes?.permissions ?? []].flat().includes(ANY_UNPUBLISHED), (type) => entityOf(type) === 'user_role') ? [`a role holds \`${ANY_UNPUBLISHED}\``] : []),
  ]
}

/**
 * Puts the rules with the access of each type that keeps an unpublished copy, in every language that holds the type. One
 * copy is enough, as a translation can be the only thing of a type that is unpublished.
 *
 * @param context - The recording, once it is known what is dropped.
 * @param policy - The rules of the config.
 * @param moderated - Whether the site has Content Moderation.
 */
export const writeRules = (context: RecordContext, { unpublished }: Pick<Policy, 'unpublished'>, moderated: boolean): void => {
  if (!context.hasToken) return
  const added = typeof unpublished === 'string' ? {} : unpublished
  for (const type of unpublishedCopies(context).keys()) {
    const rules = rulesFor(entityOf(type), { core: context.options.drupal.core, moderated }, added)
    if (!rules) continue
    for (const { access, resources } of Object.values(context.languages)) if (resources[type]) access[type] = { ...access[type], unpublished: rules } as GovernedAccess
  }
}

/**
 * Asks Decoupled Router for the paths of the unpublished resources of a language, with the build's token. A visitor is asked
 * for the same ones after it, as for every other path.
 */
export const recordDraftLookups = async (context: RecordContext, reading: LanguageReading): Promise<void> => {
  if (!context.hasToken) return
  const drafts = Object.fromEntries(copiesIn(context, reading))
  const lookups = resourceLookups(drafts, reading, context.options.defaultLanguage)
  if (lookups.length) context.log(`${reading.langcode}: ${lookups.length} router lookups with the token, for the paths of unpublished resources`)
  for (const path of counted(context.progress, `${reading.langcode} router lookups with the token`, lookups)) await record(context, path, context.authorized(), AS_ADMINISTRATOR)
}

/** Records how the site refuses a visitor one unpublished resource of each type. The mock then refuses the others so. */
export const recordRefusals = async (context: RecordContext): Promise<void> => {
  if (!context.hasToken) return
  const asked = new Set<string>()
  for (const reading of Object.values(context.languages)) {
    for (const [type, list] of copiesIn(context, reading)) {
      const { visible, forbidden } = reading.access[type] ?? {}
      const refused = list.find(({ id }) => forbidden || (visible && !visible.includes(id)))
      if (!refused || asked.has(type)) continue
      asked.add(type)
      await record(context, `${context.pathOf(reading.links[type]!.href)}/${refused.id}`, {}, AS_VISITOR)
    }
  }
}
