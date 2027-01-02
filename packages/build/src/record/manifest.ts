/** The last file of a recording: the manifest, which names every other one. It decides nothing that is recorded. */

import type { Manifest } from 'decoupled-drupal-mock'
import { DUMP_FORMAT } from 'decoupled-drupal-mock'
import type { RecordContext } from './context.ts'

/** What a manifest says of a snapshot that was not sanitized. The engine does not read it. */
export interface SnapshotBlock { snapshot?: { sanitize: { sanitized: false, profile: 'off' } } }

/**
 * Writes the manifest, which makes what was recorded a finished build.
 *
 * @param context - The recording, once it holds all it will.
 * @param block - What the command adds.
 * @returns The manifest.
 */
export const finish = ({ options, origin, cache, snapshot }: RecordContext, block: SnapshotBlock = {}): Manifest => {
  return snapshot.finish(({ files, oracleFiles }): Manifest & SnapshotBlock => ({
    preset: options.preset,
    format: DUMP_FORMAT,
    drupal: options.drupal,
    built: new Date().toISOString(),
    origin,
    languages: options.languages,
    defaultLanguage: options.defaultLanguage,
    ...(options.negotiation ? { negotiation: options.negotiation } : {}),
    files,
    ...(cache ? { cache } : {}),
    ...(Object.keys(oracleFiles).length ? { oracle: oracleFiles } : {}),
    ...block,
  }))
}
