/** Answers of a small Drupal for the tests of the wizard. */

import type { Answer } from './serve'
import { resource } from './sanitize-site'

const LIST = '/jsonapi/configurable_language/configurable_language'

/** An answer in a language, from a Drupal that names its major version. */
export const inLanguage = (langcode: string, answer: Answer): Answer => ({ ...answer, headers: { 'content-language': langcode, 'cache-control': 'max-age=60, public', 'x-generator': 'Drupal 11 (https://www.drupal.org)', ...answer.headers } })

export const missing = (langcode = 'en'): Answer => inLanguage(langcode, { status: 404, body: { errors: [{ status: '404' }] } })

/** An index with some types, under a prefix. */
export const index = (types: string[], langcode = 'en', lang = ''): Answer => inLanguage(langcode, { body: { links: Object.fromEntries(['self', ...types].map((type) => [type, { href: type === 'self' ? `${lang}/jsonapi` : `${lang}/jsonapi/${type.replace('--', '/')}` }])) } })

/** The list of the languages, each linked under the prefix of the default one, which is the first. */
export const listed = (codes: string[], lang = ''): Answer => inLanguage(codes[0]!, { body: { data: codes.map((code) => ({ ...resource('configurable_language--configurable_language', `u-${code}`, { drupal_internal__id: code, locked: false }), links: { self: { href: `${lang}${LIST}/u-${code}` } } })) } })

/** The answers of a site in one language without a prefix. */
export const oneLanguage = (types: string[]): Record<string, Answer> => ({ [LIST]: missing(), '/jsonapi': index(types) })

/** The answers of a site in English and Spanish, each under its prefix. */
export const twoLanguages = (types: string[]): Record<string, Answer> => ({ [LIST]: listed(['en', 'es'], '/en'), '/en/jsonapi': index(types, 'en', '/en'), '/es/jsonapi': index(types, 'es', '/es') })

/** The answers of a site whose list of languages no visitor reads. */
export const hiddenLanguages = (types: string[]): Record<string, Answer> => ({ [LIST]: inLanguage('en', { body: { data: [] } }), '/en/jsonapi': missing(), '/jsonapi': index(types), '/es/jsonapi': index(types, 'es', '/es') })

export { LIST }
