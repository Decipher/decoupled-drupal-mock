/** The last file of a recording: the manifest, which names every other one. It decides nothing that is recorded. */

import type { Manifest } from 'decoupled-drupal-mock'
import { DUMP_FORMAT } from 'decoupled-drupal-mock'
import type { RecordContext } from './context.ts'

/**
 * Writes the manifest, which makes what was recorded a finished build.
 *
 * @param context - The recording, once it holds all it will.
 * @returns The manifest.
 */
export const finish = ({ options, origin, cache, snapshot }: RecordContext): Manifest => {
  const manifest: Manifest = {
    preset: options.preset,
    format: DUMP_FORMAT,
    drupal: options.drupal,
    built: new Date().toISOString(),
    origin,
    languages: options.languages,
    defaultLanguage: options.defaultLanguage,
    ...(options.negotiation ? { negotiation: options.negotiation } : {}),
    files: snapshot.files,
    ...(cache ? { cache } : {}),
    ...(Object.keys(snapshot.oracleFiles).length ? { oracle: snapshot.oracleFiles } : {}),
  }
  snapshot.finish(manifest)
  return manifest
}
