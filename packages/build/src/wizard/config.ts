// Makes the text of the config and the names of the variables it refers to. It writes nothing.
import type { Draft } from './session.ts'

/** The config, with its keys in the order they are explained in. A default that nobody chose is left out, but for the files. */
export const configOf = ({ name, baseUrl, out, languages, defaultLanguage, composerDir, drupal, access, allowProduction, sanitize, files, limits, requests, routes }: Draft): Record<string, unknown> => ({
  name,
  site: baseUrl,
  out,
  languages,
  defaultLanguage,
  ...(composerDir === undefined ? {} : { composerDir }),
  ...(drupal && Object.keys(drupal).length ? { drupal } : {}),
  ...(access ? { access } : {}),
  ...(allowProduction ? { allowProduction } : {}),
  ...(sanitize && Object.keys(sanitize).length ? { sanitize } : {}),
  files: { mode: files },
  ...(limits && Object.keys(limits).length ? { limits } : {}),
  ...(requests ? { requests } : {}),
  ...(routes?.length ? { routes } : {}),
})

/** The variables that a config refers to, each once. */
export const variablesOf = (text: string): string[] => [...new Set([...text.matchAll(/\$\{([A-Z][A-Z0-9_]*)\}/g)].map(([, name]) => name!))]

/**
 * Whether a text holds a secret as it is. One of a few letters is looked for as a whole value, as it can be part of a word.
 *
 * @param text - The text of the config.
 * @param secrets - The secrets that were given.
 */
export const holdsSecret = (text: string, secrets: string[]): boolean => secrets.filter(Boolean).map((secret) => JSON.stringify(secret)).some((quoted) => text.includes(quoted) || (quoted.length > 9 && text.includes(quoted.slice(1, -1))))
